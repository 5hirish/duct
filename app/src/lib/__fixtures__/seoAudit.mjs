// What the SEO audit app (#950) can be answered, for /preview and the tests:
// every answer Duct gives the app's question (the tool `site_check`), in the
// shape the backend returns it, and each refusal it can meet. `audit` is the
// answer of its second tool (`audit_summary`), held beside the check the way
// the app holds the two once both are in.
//
// The business is Solo, the fictional budgeting app for freelancers of
// solo-story.mjs, and its competitor Ledgerling; nothing here is real. The
// shapes are the backend's (service/app_host/site_check.py for the answer,
// agents/audit/quick_check.py for the twelve checks, agents/audit/summary.py
// for the stored audit in brief): `first`, `later`, `competitor`, `blocked`,
// `noSite` and the refusals are that tool's own answers against a faked web,
// field for field. `seven` and `sevenLater` are the homepage the approved
// design was drawn from (seven of twelve pass), which the tool's own sample
// site is too healthy to show.
//
// `long` and `auditedLong` are what a layout has to survive and a sample
// never shows: a long address, a title with no place to break, a sitemap in
// the thousands, and an audit whose every sentence runs to its limit.
//
// No JSON import: Node reads this file as plainly as the app's bundler does.

const DAY = "2026-12-27";
const SOLO = { host: "solobudget.app", url: "https://solobudget.app/", own: true };

const check = (id, group, status, facts = {}) => ({ id, group, status, facts });

// The twelve checks of Solo's homepage on its first check: always twelve, always in this order.
const TWELVE = [
  check("indexable", "found", "pass"),
  check("https", "found", "pass"),
  check("sitemap", "found", "pass", { pages: 14 }),
  check("rendered", "found", "pass", { words: 80, scripted: false }),
  check("title", "understood", "pass", { text: "Budgeting for people who freelance | Solo", length: 41 }),
  check("description", "understood", "fail", { length: 0 }),
  check("heading", "understood", "pass", { count: 1, text: "Budget on an income that moves" }),
  check("structured", "understood", "pass", { types: ["Organization"] }),
  check("speed", "fast", "pass", { ms: 120 }),
  check("redirects", "fast", "pass", { hops: 0 }),
  check("share", "shared", "fail"),
  check("alt", "shared", "pass", { images: 0, missing: 0 }),
];

/** The twelve with some of them changed: `{ id: [status, facts] }`. */
const twelve = (changes = {}) => TWELVE.map((one) => (changes[one.id] ? check(one.id, one.group, ...changes[one.id]) : one));

// The backend's own arithmetic (quick_check.py POINTS, scoring.py BANDS), so
// a fixture's score and band are the ones its checks would really be given.
const POINTS = { pass: 1, warn: 0.5, fail: 0 };
const BANDS = [[85, "healthy"], [70, "good"], [55, "needs_work"], [0, "critical"]];

function quickCheck(checks) {
  const scored = checks.filter((one) => one.status in POINTS);
  const score = scored.length ? Math.round((scored.reduce((sum, one) => sum + POINTS[one.status], 0) / scored.length) * 100) : 0;
  return { score, band: BANDS.find(([floor]) => score >= floor)[1], complete: checks.every((one) => one.status !== "pending"), checks };
}

const checked = (checks, extra = {}) => ({
  status: "checked",
  day: DAY,
  site: SOLO,
  checked_at: "2026-12-27T07:38:52.217050+00:00",
  read_back: false,
  passed: checks.filter((one) => one.status === "pass").length,
  total: checks.length,
  quick_check: quickCheck(checks),
  previous: null,
  audit: null,
  ...extra,
});

const DESCRIPTION = "Solo is a budgeting app for freelancers: plan irregular income, set aside tax as you earn, and see what is safe to spend this month.";

// Overnight the description was written and the title was cut too short.
const LATER = twelve({
  title: ["warn", { text: "Solo", length: 4, bound: "short" }],
  description: ["pass", { text: DESCRIPTION, length: 132 }],
});
const PREVIOUS = { day: "2026-12-26", score: 83, passed: 10, score_change: 5, now_passing: ["description"], new_problems: ["title"] };

// The homepage the design was drawn from: seven pass, two fail, three warn.
const SEVEN = twelve({
  sitemap: ["pass", { pages: 48 }],
  rendered: ["pass", { words: 1240, scripted: false }],
  heading: ["warn", { count: 3, text: "Budget on an income that moves" }],
  structured: ["warn", { types: [] }],
  speed: ["pass", { ms: 320 }],
  alt: ["warn", { images: 14, missing: 6 }],
});

const AUDIT = {
  ref: "art:seo-audit-solobudget.app",
  at: "2026-12-20T10:02:11+00:00",
  score: 62,
  band: "needs_work",
  headline: "Solo reads well once you find it, and most of its pages are hard to find.",
  signals: ["24 of 48 pages read", "9 pages share one title", "No page answers a question people search"],
  pages_read: 24,
  pages_listed: 48,
  findings: 17,
  areas: [
    { id: "on_page_seo", label: "On-page SEO", score: 48 },
    { id: "internal_linking", label: "Internal links", score: 52 },
    { id: "content_quality", label: "Content quality", score: 55 },
    { id: "trust_signals", label: "Trust signals", score: 64 },
    { id: "technical_foundation", label: "Technical foundation", score: 71 },
    { id: "structured_data", label: "Structured data", score: 74 },
    { id: "site_speed", label: "Speed", score: 84 },
    { id: "mobile", label: "Mobile", score: 88 },
    { id: "social_sharing", label: "Sharing", score: 90 },
  ],
  fixes: [
    { rank: 1, title: "Give every page its own title", why: "Nine pages share the title \"Solo\", so search results cannot tell them apart.", impact: "high", effort: "low", pages: 9 },
    { rank: 2, title: "Write a description for the pricing page", why: "Search engines are writing the snippet for your most visited page themselves.", impact: "high", effort: "low", pages: 1 },
    { rank: 3, title: "Add a share picture", why: "Links to Solo show as plain text on LinkedIn and in chats.", impact: "medium", effort: "low", pages: 0 },
    { rank: 4, title: "Answer \"how to budget irregular income\" on its own page", why: "It is what your readers search for and no page of yours is about it.", impact: "high", effort: "high", pages: 0 },
    { rank: 5, title: "Describe the screenshots on the features page", why: "Six of eight images have no description for search engines or screen readers.", impact: "low", effort: "low", pages: 1 },
  ],
  since: { at: "2026-12-06T09:00:00+00:00", score_change: 7, gone: 4, new: 1 },
  history: [
    { at: "2026-12-06T09:00:00+00:00", score: 55 },
    { at: "2026-11-22T16:20:45+00:00", score: 51 },
  ],
};

const LEDGERLING = { host: "ledgerling.example", url: "https://www.ledgerling.example/", own: false };
// Shown with two checks still waiting: robots.txt and the sitemap did not arrive in time.
const THEIRS = [
  check("indexable", "found", "pending"),
  check("https", "found", "pass"),
  check("sitemap", "found", "pending"),
  check("rendered", "found", "pass", { words: 412, scripted: false }),
  check("title", "understood", "pass", { text: "Ledgerling: bookkeeping for one-person businesses", length: 49 }),
  check("description", "understood", "warn", { text: "Bookkeeping that takes ten minutes a week.", length: 42, bound: "short" }),
  check("heading", "understood", "pass", { count: 1, text: "Your books, done by Friday" }),
  check("structured", "understood", "pass", { types: ["Organization", "SoftwareApplication"] }),
  check("speed", "fast", "pass", { ms: 310 }),
  check("redirects", "fast", "pass", { hops: 1 }),
  check("share", "shared", "pass"),
  check("alt", "shared", "pass", { images: 6, missing: 0 }),
];

const LONG_SITE = { host: "handwerker-buchhaltungssoftware-fuer-selbststaendige.example", url: "https://www.handwerker-buchhaltungssoftware-fuer-selbststaendige.example/", own: true };
const LONG_WORD = "Rechnungsstellungsautomatisierungsverbesserungsmaßnahmenübersichtsseite";
const LONG = twelve({
  sitemap: ["pass", { pages: 1248 }],
  rendered: ["warn", { words: 96, scripted: true }],
  title: ["warn", { text: `Handwerker-Buchhaltungssoftware für Selbstständige und Freiberufler: ${LONG_WORD} mit Zahlungserinnerungen`, length: 142, bound: "long" }],
  description: ["warn", { text: `${DESCRIPTION} ${DESCRIPTION}`, length: 265, bound: "long" }],
  heading: ["warn", { count: 4, text: LONG_WORD }],
  structured: ["warn", { types: [] }],
  redirects: ["warn", { hops: 3 }],
  alt: ["warn", { images: 212, missing: 187 }],
});

// Each of the audit's sentences at the length its limit allows (summary.py: a
// title 160 characters, a reason 250, the headline 240), one of them a single word.
const fill = (words, length) => `${words} `.repeat(Math.ceil(length / (words.length + 1))).slice(0, length).trim();
const AUDIT_LONG = {
  ...AUDIT,
  headline: fill("Die meisten Seiten sind schwer zu finden, und die Preisseite verliert die Besucher im zweiten Absatz.", 240),
  pages_read: 1248,
  pages_listed: 12480,
  findings: 143,
  areas: AUDIT.areas.map((area, i) => (i === 1 ? { ...area, label: "Interne Verlinkungsstrukturoptimierung und Ankertextverteilung" } : area)),
  fixes: AUDIT.fixes.map((fix, i) => ({
    ...fix,
    title: i === 0 ? fill(`${LONG_WORD} überarbeiten und jeder Seite einen eigenen Titel geben`, 160) : fill(`Schreiben Sie eine Beschreibung für die ${LONG_WORD}`, 160),
    why: fill("Neun Seiten teilen sich denselben Titel, deshalb können Suchergebnisse sie nicht unterscheiden.", 250),
    pages: i === 0 ? 1187 : fix.pages,
  })),
  since: { at: "2026-12-06T09:00:00+00:00", score_change: -12, gone: 14, new: 23 },
};

/** Every answer `site_check` gives (with `audit_summary`'s as `audit`), by the screen it puts the app on. */
export const SEO_AUDIT = {
  // The tool's own first answer for a site: no earlier day, no stored audit.
  first: checked(TWELVE, { day: "2026-12-26", checked_at: "2026-12-26T07:41:09.153143+00:00" }),
  // A later day, compared with the first.
  later: checked(LATER, { previous: PREVIOUS }),
  // Opened again after a full audit was stored: read back, with the audit in brief.
  audited: checked(LATER, { read_back: true, previous: PREVIOUS, audit: AUDIT }),
  // The only audit so far: nothing to compare with and no earlier scores.
  auditedOnce: checked(LATER, { read_back: true, audit: { ...AUDIT, since: null, history: [] } }),
  auditedLong: checked(LONG, { site: LONG_SITE, read_back: true, audit: AUDIT_LONG }),
  seven: checked(SEVEN, { checked_at: "2026-12-27T09:12:00+00:00" }),
  sevenLater: checked(SEVEN, {
    checked_at: "2026-12-27T09:12:00+00:00",
    previous: { day: "2026-12-20", score: 67, passed: 6, score_change: 4, now_passing: ["title", "speed"], new_problems: ["share"] },
  }),
  unchanged: checked(SEVEN, { previous: { day: "2026-12-20", score: 71, passed: 7, score_change: 0, now_passing: [], new_problems: [] } }),
  clean: checked(twelve({ description: ["pass", { text: DESCRIPTION, length: 132 }], share: ["pass", {}] })),
  competitor: checked(THEIRS, { site: LEDGERLING, checked_at: "2026-12-27T07:39:30.234403+00:00" }),
  long: checked(LONG, { site: LONG_SITE, previous: { day: "2026-12-20", score: 58, passed: 6, score_change: -8, now_passing: [], new_problems: ["title", "redirects"] } }),
  noSite: { status: "no_site", day: DAY },
  blocked: { status: "blocked", day: DAY, site: SOLO, http_status: 403 },
  blockedCompetitor: { status: "blocked", day: DAY, site: LEDGERLING, http_status: 403 },
};

/** The refusals the app has words for: `{ code, error, ... }` as a `CallToolResult` carries them. */
export const SEO_AUDIT_REFUSALS = {
  notNamed: { code: "not_allowed", reason: "not_named", error: "Duct checks the project's own site and the sites it names as competitors. Add this one to the project to check it." },
  notPlain: { code: "not_allowed", reason: "not_plain", error: "That address cannot be checked." },
  notPublic: { code: "not_allowed", reason: "not_public", error: "That is not a public website address." },
  badArguments: { code: "bad_arguments", error: "url is a website address." },
  fetchFailed: { code: "fetch_failed", error: "That site did not answer. Check the address and try again." },
  timeout: { code: "timeout", error: "The site took too long to answer." },
  rateLimited: { code: "rate_limited", retry_after: 1412, error: "Too many calls; try again in 1412 seconds." },
  turnedOff: { code: "turned_off", error: "You turned this off for the app." },
  internal: { code: "internal", error: "The check failed." },
};
