// The SEO audit app's rules and words, with nothing drawn: which screen it
// is on, what each of the twelve checks found, which fixes lead, what changed
// since last time, and every request a button types into Canvas.
//
// Kept apart from the components so each rule is one plain function: the
// app's unit tests call them with the answers Duct can give and check what
// follows.
//
// What Duct answers is its own contract (the tool named site_check):
//   { status, day, site: { host, url, own }, checked_at, passed, total,
//     quick_check: { band, complete, checks }, previous, audit }
// and a refusal carries a code, sometimes a reason or a wait. Every field is
// read defensively: a kept answer written by an older Duct is still an answer.
//
// The words for a check are the SEO Audit page's own (components/audit in the
// app), copied here because an app carries its own words. Change one there
// and change it here, so a check reads the same in both places.

/** What an answer says happened. */
export const STATUS = { checked: "checked", noSite: "no_site", blocked: "blocked" };

/** How one check fared. Only the first three are verdicts. */
export const CHECK = { pass: "pass", warn: "warn", fail: "fail", pending: "pending", unknown: "unknown" };

/** The refusal codes the app words itself; any other is Duct's fault, said plainly. */
export const CODE = {
  noHost: "no_host",
  turnedOff: "turned_off",
  notAllowed: "not_allowed",
  badArguments: "bad_arguments",
  fetchFailed: "fetch_failed",
  timeout: "timeout",
  rateLimited: "rate_limited",
  signedOut: "signed_out",
};

/** Why an address was refused, when Duct says. */
export const REASON = { notNamed: "not_named", notPlain: "not_plain", notPublic: "not_public" };

/** Every screen the app has. One is on at a time (`screenOf`). */
export const VIEW = {
  reading: "reading",
  check: "check",
  audited: "audited",
  noSite: "no_site",
  blocked: "blocked",
  turnedOff: "turned_off",
  failed: "failed",
  cover: "cover",
};

/** The four questions, in the order the checks are asked. */
export const GROUPS = ["found", "understood", "fast", "shared"];
export const QUESTIONS = {
  found: "Can Google find it?",
  understood: "Does Google understand it?",
  fast: "Is it fast?",
  shared: "Does it share well?",
};

export const CHECK_NAMES = {
  indexable: "Open to search engines",
  https: "Secure address",
  sitemap: "Sitemap",
  rendered: "Readable without scripts",
  title: "Page title",
  description: "Search snippet",
  heading: "One main heading",
  structured: "Structured data",
  speed: "First response",
  redirects: "Redirects",
  share: "Share preview",
  alt: "Image descriptions",
};

/** A status as a word, for a reader who cannot see its colour. */
export const STATUS_WORDS = { pass: "Fine", warn: "Worth a look", fail: "Fix now", pending: "Still reading", unknown: "Couldn't be read" };
/** The same two verdicts on a site that is not hers to fix. */
export const THEIR_WORDS = { warn: "Worth a look", fail: "Not passing" };

export const BAND_NAMES = { healthy: "Healthy", good: "Good", needs_work: "Needs work", critical: "Critical" };
/** The colour a band takes: green, amber or red, always beside its name or number. */
export const BAND_TONES = { healthy: CHECK.pass, good: CHECK.pass, needs_work: CHECK.warn, critical: CHECK.fail };

export const IMPACT = { high: "High impact", medium: "Medium impact", low: "Low impact" };
export const EFFORT = { low: "Low effort", medium: "Medium effort", high: "High effort" };
export const EFFORT_STEPS = { low: 1, medium: 2, high: 3 };

/** How many of each thing a screen opens on. */
export const MAX_FIRST = 3;
export const MAX_FIXES = 5;
export const MAX_BARS = 4;
export const MAX_CHIPS = 3;
export const MAX_GROUP_CHECKS = 6;
/** This audit and the five before it. */
export const MAX_RUNS = 6;

/** Said where a button's request did not reach Canvas. */
export const CANVAS_CLOSED = "Canvas didn't open. Open Canvas from the menu on the left and ask Duct for this there.";
/** Said under the button that types a request, before it is pressed. */
export const ASK_NOTE = "It types the request into Canvas. You decide whether to send it. About three minutes, on the AI you connected.";

// A warning is half a pass, as Duct scores it; a question at or above the
// first share reads as passing, at or above the second as worth a look.
const POINTS = { pass: 1, warn: 0.5, fail: 0 };
const GROUP_PASS_SHARE = 0.85;
const GROUP_WARN_SHARE = 0.5;
// The audit's own bands for a score out of 100 (its scoring module), used
// only to colour a bar that already says its number.
const SCORE_GOOD = 70;
const SCORE_WEAK = 55;
// A bar with nothing in it still shows where it starts.
const MIN_BAR_PERCENT = 6;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

const text = (value) => (typeof value === "string" ? value.trim() : "");
const whole = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
const two = (n) => String(n).padStart(2, "0");
const many = (n, one, other) => `${n} ${n === 1 ? one : other}`;
const answered = (check) => check.status in POINTS;

/** The reader's own date, as YYYY-MM-DD: their morning, not the server's. */
export function localDay(now = new Date()) {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * A day as "Dec 20", or "" when it is not one. Built from the app's own
 * month names and the day's number, so nothing of the value it was given can
 * reach the words: this is also what a request typed into Canvas says.
 */
export function dayWords(value) {
  const said = text(value);
  // A plain day is that day; a moment is the reader's own day at that moment. Anything else is not a date.
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(said);
  const moment = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?$/.test(said);
  const at = plain ? new Date(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3])) : moment ? new Date(said) : null;
  if (!at || Number.isNaN(at.getTime())) return "";
  return `${MONTHS[at.getMonth()]} ${at.getDate()}`;
}

/** A number as the reader's language groups it. */
export function numberWords(value, locale) {
  try {
    return whole(value).toLocaleString(locale || "en");
  } catch {
    // A locale this browser does not know.
    return whole(value).toLocaleString("en");
  }
}

function clock(at, locale) {
  const options = { hour: "numeric", minute: "2-digit" };
  try {
    return new Intl.DateTimeFormat(locale || "en", options).format(at);
  } catch {
    return new Intl.DateTimeFormat("en", options).format(at);
  }
}

/** The twelve checks of an answer, cleaned: a check needs an id and a status. */
export function checksOf(answer) {
  const listed = Array.isArray(answer?.quick_check?.checks) ? answer.quick_check.checks : [];
  return listed
    .filter((check) => check && text(check.id) && text(check.status))
    .map((check) => ({ id: check.id, group: text(check.group), status: check.status, facts: check.facts && typeof check.facts === "object" ? check.facts : {} }));
}

/** Pass, warn and fail counts, and how many have not answered. */
export function tally(checks) {
  const counts = { pass: 0, warn: 0, fail: 0, unread: 0, total: checks.length };
  for (const check of checks) {
    if (answered(check)) counts[check.status] += 1;
    else counts.unread += 1;
  }
  return counts;
}

/** The colour a share of passes takes (0 to 1; null while nothing has answered): the ring's and each bar's. */
export const shareTone = (share) => (share == null ? CHECK.pending : share >= GROUP_PASS_SHARE ? CHECK.pass : share >= GROUP_WARN_SHARE ? CHECK.warn : CHECK.fail);

/** One row a question: its checks, how many pass, its share of points (null while none answered) and the tone its bar takes. */
export function groupChecks(checks) {
  return GROUPS.map((id) => {
    const own = checks.filter((check) => check.group === id);
    const scored = own.filter(answered);
    const share = scored.length ? scored.reduce((sum, check) => sum + POINTS[check.status], 0) / scored.length : null;
    return { id, checks: own, pass: own.filter((check) => check.status === CHECK.pass).length, total: own.length, share, tone: shareTone(share) };
  });
}

/**
 * The question the headline is about: the weakest one that holds a failure
 * (the earlier one on a tie: a site nobody can find has a bigger problem than
 * a plain share card), or null when nothing fails.
 */
function weakestGroup(checks) {
  let weakest = null;
  for (const group of groupChecks(checks)) {
    if (group.share == null || !group.checks.some((check) => check.status === CHECK.fail)) continue;
    if (!weakest || group.share < weakest.share) weakest = group;
  }
  return weakest;
}

/** The headline, chosen as the page chooses it: every check fine, warnings only, or the weakest question. */
export function headline(checks, host) {
  const { warn, fail } = tally(checks);
  const site = text(host) || "This site";
  if (!warn && !fail) return `${site} passes every check Duct can run from here.`;
  const weakest = weakestGroup(checks);
  if (weakest?.id === "found") return `Search engines may struggle to reach ${site}.`;
  if (weakest?.id === "understood") return `Google can reach ${site}, but can't quite read it yet.`;
  if (weakest?.id === "fast") return `${site} is slow to answer, and that costs visitors.`;
  if (weakest?.id === "shared") return `${site} looks plain when someone shares it.`;
  // Warnings only: say what is true, and let the list under it say the rest.
  return `Google can find and read ${site}.`;
}

/** "7 of 12 checks pass. 2 need fixing now, and 3 are worth a look." */
export function countLine(answer) {
  const checks = checksOf(answer);
  const { pass, warn, fail, unread, total } = tally(checks);
  const passed = Number.isInteger(answer?.passed) ? answer.passed : pass;
  const of = Number.isInteger(answer?.total) ? answer.total : total;
  const fix = fail ? `${fail} ${fail === 1 ? "needs" : "need"} fixing now` : "";
  const look = warn ? `${warn} ${warn === 1 ? "is" : "are"} worth a look` : "";
  const parts = [`${passed} of ${of} checks pass.`];
  if (fix && look) parts.push(`${fix}, and ${look}.`);
  else if (fix || look) parts.push(`${fix || look}.`);
  // A check that did not answer is said as that, never counted as a failure.
  if (unread) parts.push(`${unread} couldn't be read this time.`);
  return parts.join(" ");
}

/** The colour of the ring: the share that passes of the checks that answered, so one still unread is not held against the site. */
export function ringTone(checks) {
  const { pass, total, unread } = tally(checks);
  return shareTone(total > unread ? pass / (total - unread) : null);
}

/** Under the fold's label: "7 fine, 5 to look at". */
export function foldNote(checks) {
  const { pass, warn, fail, unread } = tally(checks);
  return [`${pass} fine`, warn + fail ? `${warn + fail} to look at` : "", unread ? `${unread} not read` : ""].filter(Boolean).join(", ");
}

/**
 * The checks worth fixing first: failures before warnings, and among the
 * failures the headline's own question leads, so the first fix is the one the
 * sentence above it is about. Otherwise each in the order they are asked.
 */
export function topFixes(checks, limit = MAX_FIRST) {
  const having = (status) => checks.filter((check) => check.status === status);
  const lead = weakestGroup(checks)?.id;
  const failures = having(CHECK.fail);
  const ordered = [...failures.filter((check) => check.group === lead), ...failures.filter((check) => check.group !== lead)];
  return [...ordered, ...having(CHECK.warn)].slice(0, limit);
}

/** How many pages the sitemap lists, or 0 when the check gives no count. */
export function pagesListed(checks) {
  const sitemap = checks.find((check) => check.id === "sitemap");
  return sitemap && answered(sitemap) ? whole(sitemap.facts.pages) : 0;
}

/** The full-audit card's headline: the count when the sitemap gave one. */
export function fullTitle(pages, locale) {
  return pages > 1
    ? `That was 1 page. Your sitemap lists ${numberWords(pages, locale)}.`
    : "That was your homepage. The full audit follows its links to the rest.";
}

const unreadIn = (group) => group.checks.filter((check) => !answered(check)).length;

/** A bar a question: how much of it passes. */
export function questionBars(checks) {
  return groupChecks(checks).map((group) => ({
    id: group.id,
    name: QUESTIONS[group.id],
    tone: group.tone,
    width: group.share == null ? 0 : Math.max(MIN_BAR_PERCENT, Math.round(group.share * 100)),
    note: group.share == null ? "Not read yet" : `${group.pass} of ${group.total} pass${unreadIn(group) ? `, ${unreadIn(group)} not read` : ""}`,
  }));
}

const scoreOf = (value) => Math.max(0, Math.min(100, whole(value)));
/** The colour of a score out of 100. */
export const scoreTone = (score) => (score >= SCORE_GOOD ? CHECK.pass : score >= SCORE_WEAK ? CHECK.warn : CHECK.fail);

/** The audit's areas, cleaned, weakest first as Duct sends them. */
export function areasOf(audit) {
  const listed = Array.isArray(audit?.areas) ? audit.areas : [];
  return listed.filter((area) => area && text(area.label)).map((area) => ({ id: text(area.id) || text(area.label), label: text(area.label), score: scoreOf(area.score) }));
}

/** A bar for each of the four weakest areas. */
export function areaBars(audit) {
  return areasOf(audit).slice(0, MAX_BARS).map((area) => ({
    id: area.id,
    name: area.label,
    tone: scoreTone(area.score),
    width: Math.max(MIN_BAR_PERCENT, area.score),
    note: `${area.score} out of 100`,
  }));
}

/** "The four weakest of nine areas.", or "" when every area is shown. */
export function areasNote(audit) {
  const count = areasOf(audit).length;
  return count > MAX_BARS ? `The ${NUMBER_WORDS[MAX_BARS]} weakest of ${NUMBER_WORDS[count] || count} areas.` : "";
}

/** The audit's top fixes, cleaned: a fix needs its place and a title. */
export function fixesOf(audit) {
  const listed = Array.isArray(audit?.fixes) ? audit.fixes : [];
  return listed
    .filter((fix) => fix && Number.isInteger(fix.rank) && fix.rank >= 1 && fix.rank <= MAX_FIXES && text(fix.title))
    .slice(0, MAX_FIXES)
    .map((fix) => ({
      rank: fix.rank,
      title: text(fix.title),
      why: text(fix.why),
      impact: fix.impact in IMPACT ? fix.impact : "medium",
      effort: fix.effort in EFFORT ? fix.effort : "medium",
      pages: whole(fix.pages),
    }));
}

/** "17 findings across 5 areas." */
export function findingsLine(audit) {
  const findings = whole(audit?.findings);
  const areas = areasOf(audit).length;
  if (!findings) return "The audit found nothing to act on.";
  return areas ? `${many(findings, "finding", "findings")} across ${many(areas, "area", "areas")}.` : `${many(findings, "finding", "findings")}.`;
}

/** The audit's own verdict, or a plain one when it wrote none. */
export function auditHeadline(audit) {
  return text(audit?.headline) || `Your last full audit scored ${scoreOf(audit?.score)} out of 100.`;
}

/** The top line once an audit is stored: "24 of 48 pages read, full audit on Dec 20". */
export function auditReadWords(audit, locale) {
  const read = whole(audit?.pages_read);
  const listed = whole(audit?.pages_listed);
  const on = dayWords(audit?.at);
  const pages = listed >= read && listed > 0
    ? `${numberWords(read, locale)} of ${numberWords(listed, locale)} pages read`
    : `${numberWords(read, locale)} ${read === 1 ? "page" : "pages"} read`;
  return `${pages}, full audit${on ? ` on ${on}` : ""}`;
}

/** The top line of a homepage check: what was read, and when. */
export function readWords(answer, today, locale) {
  const what = answer?.site?.own === true ? "homepage only" : "a competitor's homepage";
  const day = text(answer?.day);
  if (day && today && day !== today) return `${what}, checked ${dayWords(day) || "earlier"}`;
  const at = new Date(text(answer?.checked_at));
  return Number.isNaN(at.getTime()) || !text(answer?.checked_at) ? `${what}, checked today` : `${what}, checked today at ${clock(at, locale)}`;
}

const ids = (list) => (Array.isArray(list) ? list.filter((id) => typeof id === "string" && id in CHECK_NAMES) : []);

/**
 * What changed since the last visit, as up to three chips `{ icon, good, text }`.
 *
 * The first chip is the same count the ring shows ("7 of 12"), compared with
 * that day's: "1 more than Dec 20". It never says "fixed": a reader took that
 * for somebody having changed her site. A new problem is named in the person's
 * words on her own site, and by the check's name on a competitor's.
 */
export function previousChips(previous, checks, own = true) {
  if (!previous || typeof previous !== "object") return [];
  const day = dayWords(previous.day);
  const fine = ids(previous.now_passing);
  const fresh = ids(previous.new_problems);
  if (!fine.length && !fresh.length) return [{ icon: "same", good: false, text: `Nothing changed since ${day || "your last visit"}` }];
  // An answer without that day's count still knows which checks moved.
  const change = Number.isInteger(previous.passed) ? tally(checks).pass - previous.passed : fine.length - fresh.length;
  const then = day ? `${day}, your last visit` : "your last visit";
  const counted = change > 0 ? `${change} more than ${then}` : change < 0 ? `${-change} fewer than ${then}` : `Same count as ${then}`;
  const chips = [{ icon: change > 0 ? "up" : change < 0 ? "down" : "same", good: change > 0, text: counted }];
  if (fine.length) chips.push({ icon: "check", good: false, text: `Now fine: ${CHECK_NAMES[fine[0]]}` });
  if (fresh.length) {
    const now = checks.find((check) => check.id === fresh[0]);
    chips.push({ icon: "plus", good: false, text: `New problem: ${own && now ? problemTitle(now) : CHECK_NAMES[fresh[0]]}` });
  }
  return chips.slice(0, MAX_CHIPS);
}

/** What changed since the audit before this one, as up to three chips. */
export function sinceChips(since) {
  if (!since || typeof since !== "object") return [];
  const day = dayWords(since.at);
  const before = day ? `the ${day} audit` : "the audit before";
  const change = Math.round(Number(since.score_change) || 0);
  const chips = [
    change > 0 ? { icon: "up", good: true, text: `Up ${change} since ${before}` }
    : change < 0 ? { icon: "down", good: false, text: `Down ${-change} since ${before}` }
    : { icon: "same", good: false, text: `Same score as ${before}` },
  ];
  const gone = whole(since.gone);
  const fresh = whole(since.new);
  if (gone) chips.push({ icon: "check", good: false, text: `${many(gone, "problem", "problems")} gone` });
  if (fresh) chips.push({ icon: "plus", good: false, text: many(fresh, "new problem", "new problems") });
  return chips.slice(0, MAX_CHIPS);
}

/** This audit, then the ones before it, newest first: `{ key, when, score, tone, note }`. */
export function runsOf(audit) {
  const earlier = Array.isArray(audit?.history) ? audit.history.filter((run) => run && typeof run === "object") : [];
  return [{ at: audit?.at, score: audit?.score, note: "this one" }, ...earlier].slice(0, MAX_RUNS).map((run, i) => {
    const score = scoreOf(run.score);
    return { key: `${i}:${text(run.at)}`, when: dayWords(run.at) || "Earlier", score, tone: scoreTone(score), note: run.note || "" };
  });
}

/** What one check found, in a sentence. The site's own words are quoted as text. */
export function foundWords(check, locale) {
  const f = check.facts || {};
  const s = check.status;
  if (s === CHECK.pending) return "Still reading. Check again in a moment.";
  if (s === CHECK.unknown) return "Couldn't read this one; the full audit tries again";
  switch (check.id) {
    case "indexable":
      if (f.reason === "noindex") return "The page asks search engines not to list it";
      if (f.reason === "robots") return "robots.txt shuts every crawler out";
      return "Nothing tells search engines to stay away";
    case "https":
      return s === CHECK.pass ? "Served over HTTPS" : "Served without HTTPS";
    case "sitemap":
      if (s === CHECK.pass) return `${numberWords(f.pages, locale)} ${whole(f.pages) === 1 ? "page" : "pages"} listed`;
      return f.empty ? "Found, but it lists no pages" : "No sitemap found";
    case "rendered": {
      const words = numberWords(f.words, locale);
      if (s === CHECK.fail) return "The page is empty until scripts run";
      if (s === CHECK.warn && f.scripted) return "Most of the page appears only after scripts run";
      return s === CHECK.warn ? `Only ${words} words in the first response` : `${words} words in the first response`;
    }
    case "title": {
      const length = whole(f.length);
      const quoted = `“${text(f.text)}” · ${length} characters`;
      if (!length) return "No title";
      if (s === CHECK.warn) return f.bound === "short" ? `${quoted}, too short to say much` : `${quoted}, Google cuts it near 60`;
      return quoted;
    }
    case "description": {
      const length = whole(f.length);
      if (!length) return "Missing, so Google writes its own";
      if (s === CHECK.warn) return f.bound === "short" ? `${length} characters, room to say more` : `${length} characters, Google cuts it near 155`;
      return `${length} characters`;
    }
    case "heading": {
      const count = whole(f.count);
      if (!count) return "No main heading";
      return count > 1 ? `${count} main headings on the page` : `“${text(f.text)}”`;
    }
    case "structured": {
      const types = (Array.isArray(f.types) ? f.types : []).filter((type) => typeof type === "string").slice(0, MAX_BARS).join(", ");
      return s === CHECK.pass ? types || "Found" : "None found";
    }
    case "speed":
      return `${numberWords(f.ms, locale)} ms to the first byte`;
    case "redirects": {
      const hops = whole(f.hops);
      return hops ? (hops === 1 ? "One hop on the way in" : `${hops} hops on the way in`) : "None on the way in";
    }
    case "share":
      if (s === CHECK.pass) return "A picture shows when the link is shared";
      return s === CHECK.warn ? "Shares as a plain card with no picture" : "Nothing set, so each site guesses what to show";
    case "alt": {
      const images = whole(f.images);
      const missing = whole(f.missing);
      if (!images) return "No images on the page";
      return missing ? `${missing} of ${images} images have no description` : "Every image is described";
    }
    default:
      return "";
  }
}

/**
 * What fixes a check that warned or failed, as the approved boards word it:
 * first what it costs her, then what to do, in words she uses. No tag or
 * file name (the SEO Audit page says "og:image" and "H1"; a founder doing
 * her own marketing does not). The how is what "Draft the fix" is for.
 */
export function fixWords(check) {
  const f = check.facts || {};
  switch (check.id) {
    case "indexable":
      return f.reason === "robots"
        ? "A file on your site tells every search engine to keep out. Change it and your pages can show up again."
        : "This page carries a note telling Google not to list it. Remove the note if the page should show up in search.";
    case "https": return "Browsers warn visitors away from an address without the padlock. Turn on HTTPS and send the old address there.";
    case "sitemap":
      return f.empty
        ? "The list is there, with no pages on it. Add your pages so Google finds every one."
        : "Google has to guess which pages you have. Publish a list of them, called a sitemap, and it finds every one.";
    case "rendered": return "The words only appear after scripts run, and many crawlers never run them. Put the main text in the page itself.";
    case "title":
      if (!whole(f.length)) return "Your link shows up with no name. Write a title of 30 to 60 characters that names what you offer.";
      return f.bound === "long"
        ? "Google cuts it off part-way. Keep it to 30 to 60 characters, with what you offer first."
        : "It is too short to say what you offer. Write 30 to 60 characters that do.";
    case "description":
      if (!whole(f.length)) return "Google writes its own when you leave it out. One sentence of 120 to 155 characters that says who you're for.";
      return f.bound === "long"
        ? "Google cuts it off part-way. Keep it to 120 to 155 characters that say who you're for."
        : "It is too short to make anyone click. Write one sentence of 120 to 155 characters that says who you're for.";
    case "heading":
      return whole(f.count) > 1
        ? "Google can't tell which one names the page. Keep one and make the others smaller headings."
        : "Nothing on the page says what it is about. Give it one headline that names what you do.";
    case "structured": return "Google guesses your name and logo, and can guess wrong. A few lines in the page tell it both.";
    case "speed": return "People leave a page that keeps them waiting. Keep a ready copy of the homepage so it answers at once.";
    case "redirects": return "Every hop adds a wait before your page shows. Link straight to the final address.";
    case "share": return "A link to you on LinkedIn or in a chat shows a blank box. One picture, 1200 × 630, fixes every share.";
    case "alt": return "Image search and screen readers can't tell what your pictures show. Describe each one in a few words.";
    default: return "";
  }
}

/** What is wrong, in the person's words. */
export function problemTitle(check) {
  const f = check.facts || {};
  switch (check.id) {
    case "indexable": return "Google is told to stay away";
    case "https": return "The address is not secure";
    case "sitemap": return f.empty ? "Your list of pages for Google is empty" : "No list of your pages for Google";
    case "rendered": return "Google sees an almost empty page";
    case "title":
      if (!whole(f.length)) return "No title on your link";
      return f.bound === "long" ? "The title gets cut off" : "The title says too little";
    case "description":
      if (!whole(f.length)) return "No line under your link on Google";
      return f.bound === "long" ? "The line under your link gets cut off" : "The line under your link says too little";
    case "heading": return whole(f.count) > 1 ? "More than one headline on the page" : "No headline on the page";
    case "structured": return "Nothing tells Google your name and logo";
    case "speed": return "The page is slow to answer";
    case "redirects": return "Visitors take a detour to reach you";
    case "share": return "Shared links show no picture";
    case "alt": return "Pictures have no description";
    default: return CHECK_NAMES[check.id] || "Check";
  }
}

// --- what a button types into Canvas -------------------------------------------------
//
// One hard rule. A request holds the app's own fixed words, her site's host,
// a fix's number, a date and the audit's reference, and nothing else. Never
// a title, a description, a headline or any other words read from a page or
// from the audit: on Canvas an address in her message may be opened by an
// agent that holds her private numbers, and page text is a stranger's.
// So each value is checked for its shape before it is used, a competitor's
// site gets no request at all, and a fix is named by its number.

const HOST = /^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const REF = /^(?:art:)?[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

/** Her own site as a request names it, or null for a site that is not hers. */
function mine(site) {
  if (site?.own !== true) return null;
  return typeof site.host === "string" && HOST.test(site.host) ? site.host : "my site";
}

// What is wrong, per check, in the app's own words: no fact of the page is in any of them.
const CHECK_ASKS = {
  indexable: "search engines are told to stay away from it. Tell me what is blocking them, draft the change and tell me where it goes.",
  https: "it is served without a secure address. Tell me the steps to serve it over HTTPS and where each one is done.",
  sitemap: "it has no working list of its pages for search engines. Draft the sitemap and tell me where it goes.",
  rendered: "search engines see an almost empty page until scripts run. Tell me what to change so the main text is in the page itself, and where.",
  title: "the title on its link in search results needs rewriting. Draft a better title and tell me where it goes.",
  description: "the line under its link on Google is missing or needs rewriting. Draft that line and tell me where it goes.",
  heading: "the homepage needs exactly one main headline. Draft it and tell me where it goes.",
  structured: "nothing tells Google its name and logo. Draft the markup and tell me where it goes.",
  speed: "the homepage is slow to answer. Tell me what to change so it answers sooner, and where.",
  redirects: "visitors take a detour to reach it. Tell me which links to change so they go straight there.",
  share: "links to it show no picture when shared. Draft what the picture should say and tell me where it goes.",
  alt: "its pictures have no description. Draft a description for each and tell me where they go.",
};

/** "Run the full audit". */
export function fullAuditRequest(site) {
  const host = mine(site);
  return host ? `Run a full SEO audit of ${host}.` : "";
}

/** "Run the audit again": names the last audit by its day, in the app's own words. */
export function againRequest(site, audit) {
  const host = mine(site);
  const since = dayWords(audit?.at);
  if (!host) return "";
  return since ? `Run the SEO audit again for ${host} and tell me what changed since ${since}.` : `Run the SEO audit again for ${host}.`;
}

/** "Draft the fix" on a homepage check: one fixed sentence a check. */
export function checkFixRequest(site, id) {
  const host = mine(site);
  return host && Object.hasOwn(CHECK_ASKS, id) ? `Help me fix this on ${host}: ${CHECK_ASKS[id]}` : "";
}

/** "Draft the fix" on an audit's fix: its number and the report, never its title. */
export function auditFixRequest(site, audit, rank) {
  const host = mine(site);
  if (!host || !Number.isInteger(rank) || rank < 1 || rank > MAX_FIXES) return "";
  const ref = typeof audit?.ref === "string" && REF.test(audit.ref) ? ` (${audit.ref})` : "";
  return `Help me with fix ${rank} from the SEO audit of ${host}${ref}. Tell me exactly what to change and on which pages, then draft the change. Only this fix.`;
}

/**
 * A check of her own site, with the stored audit in brief beside it as
 * `audit` (the app's second tool; `ask` calls it). Asked before the
 * screen is chosen, so the page never draws the homepage check and then
 * swaps it for the audit. A refusal (she turned that reading off, or it
 * failed) is no audit: the check stands. A competitor's check asks nothing.
 */
export async function withAudit(result, ask) {
  if (result?.status !== STATUS.checked || result.site?.own !== true) return result;
  const stored = await ask().catch(() => null);
  return { ...result, audit: stored?.audit && typeof stored.audit === "object" ? stored.audit : null };
}

// --- refusals and screens --------------------------------------------------------------

/** A refusal as the app keeps it: its code, and the reason or the wait Duct gave. */
export function refusalOf(error) {
  const more = error?.data && typeof error.data === "object" ? error.data : {};
  return { code: text(error?.code) || "failed", reason: text(more.reason), wait: whole(more.retry_after) };
}

const SECONDS_A_MINUTE = 60;
// From here a wait is said as an hour: nobody counts fifty-eight minutes.
const NEARLY_AN_HOUR = 55;

/** How long to wait, in words: "24 minutes", "a minute", "about an hour". */
function waitWords(seconds) {
  const minutes = Math.ceil(seconds / SECONDS_A_MINUTE);
  if (minutes >= NEARLY_AN_HOUR) return "about an hour";
  return minutes <= 1 ? "a minute" : `${minutes} minutes`;
}

// A name longer than this is not said back whole.
const MAX_HOST_CHARS = 80;

/** The address she typed, as a name to say back: no scheme, no path. Shown as text, never sent on. */
export function typedHost(typed) {
  return text(typed).toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^www\./, "").split(/[/?#\s]/)[0].slice(0, MAX_HOST_CHARS);
}

/**
 * Why a check did not happen, in the app's own words. `host` is the site
 * when the app knows it; "" reads "your site".
 */
export function refusalLine(refusal, host = "") {
  const site = text(host) || "your site";
  const Site = text(host) || "Your site";
  switch (refusal?.code) {
    case CODE.notAllowed:
      if (refusal.reason === REASON.notNamed) return "Duct checks your site and the competitors named in your project. Add this one to your project to check it.";
      if (refusal.reason === REASON.notPlain) return "Duct can't check that address. Try the site's main address.";
      if (refusal.reason === REASON.notPublic) return "That address isn't a public website, so Duct can't read it.";
      break;
    case CODE.badArguments: return "That doesn't look like a website address.";
    case CODE.fetchFailed: return `Duct couldn't reach ${site}. Check the address, then try again.`;
    case CODE.timeout: return `${Site} took too long to answer. Try again in a moment.`;
    case CODE.rateLimited: return refusal.wait ? `That was a lot of checks in a row. Try again in ${waitWords(refusal.wait)}.` : "That was a lot of checks in a row. Give it a minute, then try again.";
    case CODE.signedOut: return "You've been signed out. Sign in again and the check will be here.";
    default:
  }
  return "Something went wrong on Duct's side, not yours.";
}

/** Whether "Try again" can change anything: not until she signs in, or changes the address. */
export function canRetry(refusal) {
  return refusal?.code !== CODE.signedOut && refusal?.code !== CODE.notAllowed && refusal?.code !== CODE.badArguments;
}

const viewOfAnswer = (answer) => (answer.site?.own === true && answer.audit && typeof answer.audit === "object" ? VIEW.audited : VIEW.check);

/**
 * The one screen to draw: `{ view, answer, host, refusal, notice, formError }`.
 *
 * `ask` is what was last asked (`url` "" for her own site, `again` for a
 * fresh read), `result` and `refusal` how it ended, and `kept` the last check
 * that did land, with the `url` that was asked for it.
 *
 * No host wins over everything, then waiting, then the switch under Access.
 * A check that lands is drawn. One that does not, while an earlier answer is
 * on screen, leaves that answer there: a competitor's address that was
 * refused says so under the field she typed it in (`formError`), and a fresh
 * read of the same site that failed says so above the earlier result
 * (`notice`). Only with nothing to fall back on does a refusal take the screen.
 */
export function screenOf({ loading, ask, result, refusal, kept }) {
  const url = text(ask?.url);
  const same = kept && kept.url === url;
  const none = { answer: null, host: "", refusal: null, notice: "", formError: "" };
  if (refusal?.code === CODE.noHost) return { ...none, view: VIEW.cover };
  if (loading) return { ...none, view: VIEW.reading, host: same ? text(kept.answer.site?.host) : typedHost(url) };
  if (refusal?.code === CODE.turnedOff) return { ...none, view: VIEW.turnedOff };
  if (refusal) {
    const host = same ? text(kept.answer.site?.host) : typedHost(url);
    if (url && kept) return { ...none, view: viewOfAnswer(kept.answer), answer: kept.answer, formError: refusalLine(refusal, host) };
    if (same) return { ...none, view: viewOfAnswer(kept.answer), answer: kept.answer, notice: `${refusalLine(refusal, host)} This is the earlier result.` };
    return { ...none, view: VIEW.failed, host, refusal };
  }
  if (result?.status === STATUS.noSite) return { ...none, view: VIEW.noSite };
  if (result?.status === STATUS.blocked) {
    const host = text(result.site?.host) || typedHost(url);
    // A wall that met "Check again" leaves the day's kept result standing.
    if (ask?.again && same) return { ...none, view: viewOfAnswer(kept.answer), answer: kept.answer, notice: `${host || "The site"} turned Duct's reader away just now. This is the earlier result.` };
    return { ...none, view: VIEW.blocked, answer: result, host };
  }
  if (result?.status === STATUS.checked && checksOf(result).length) return { ...none, view: viewOfAnswer(result), answer: result };
  // An answer the app cannot read is a failure of Duct's, never a blank screen.
  return { ...none, view: VIEW.failed, host: typedHost(url), refusal: { code: "failed", reason: "", wait: 0 } };
}
