// Solo's homepage through the free score, in the shape
// `agents/audit/quick_check.py` sends. Fictional, like the rest of the story.

const check = (id, group, status, facts = {}) => ({ id, group, status, facts });

export const SOLO_QUICK_CHECK = {
  score: 71,
  band: "good",
  complete: true,
  checks: [
    check("indexable", "found", "pass"),
    check("https", "found", "pass"),
    check("sitemap", "found", "pass", { pages: 48 }),
    check("rendered", "found", "pass", { words: 1240, scripted: false }),
    check("title", "understood", "pass", { text: "Solo — budgeting for people who invoice", length: 41 }),
    check("description", "understood", "fail", { length: 0 }),
    check("heading", "understood", "warn", { count: 3, text: "Know what you can spend" }),
    check("structured", "understood", "warn", { types: [] }),
    check("speed", "fast", "pass", { ms: 320 }),
    check("redirects", "fast", "pass", { hops: 0 }),
    check("share", "shared", "fail"),
    check("alt", "shared", "warn", { images: 14, missing: 6 }),
  ],
};

// The same site a few seconds earlier: robots.txt and the sitemap still out.
export const SOLO_QUICK_CHECK_WAITING = {
  ...SOLO_QUICK_CHECK,
  score: 70,
  complete: false,
  checks: SOLO_QUICK_CHECK.checks.map((c) =>
    c.id === "sitemap" || c.id === "indexable" ? { ...c, status: "pending", facts: {} } : c,
  ),
};

// The site once the two failures are fixed: one warning left, a description
// three characters past where Google cuts it. Nothing is broken, so the
// headline must not say anything is.
const SOLO_DESCRIPTION_LONG =
  "Track income, set aside tax and see what you can spend this month. Solo is the budgeting app built for freelancers and for anyone else who sends out invoices.";
export const SOLO_QUICK_CHECK_NEARLY = {
  ...SOLO_QUICK_CHECK,
  score: 96,
  band: "healthy",
  checks: SOLO_QUICK_CHECK.checks.map((c) =>
    c.id === "description"
      ? check("description", "understood", "warn", { text: SOLO_DESCRIPTION_LONG, length: SOLO_DESCRIPTION_LONG.length, bound: "long" })
      : { ...c, status: "pass" },
  ),
};
