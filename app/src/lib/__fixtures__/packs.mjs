/**
 * PROTOTYPE: report packs, as Home and the pack page would read them.
 *
 * A pack is one reusable report plus the skill that fills it. This file is
 * the shape under test, not a contract: nothing in the backend reads it yet.
 * Invented numbers for an invented product, as every fixture here.
 *
 * The shape, and why each field is there:
 *
 *   id, title, promise     what the tile says. `promise` is one sentence.
 *   author, version        who made it; the store's byline and, later, the
 *                          thing follows and install counts hang off.
 *   goals                  which answers to "what are you growing?" it serves.
 *                          Home picks three packs by this.
 *   needs                  connector ids the report cannot be built without.
 *                          A pack with an unmet need shows example data and
 *                          a "Connect X" button in place of "Build".
 *   skill                  the Agent Skill (a SKILL.md name) that produces
 *                          the data. The pack is that skill plus `blocks`.
 *   ask                    the sentence the composer sends to build it, and
 *                          one of the hints the composer rotates through.
 *   cover                  the tile's picture, drawn from `sample`, never a
 *                          screenshot: it restyles with the theme and shows
 *                          the person's own numbers once the report exists.
 *   blocks                 the report: built-in block types the app already
 *                          draws (GrowthReportView), plus `applet` blocks.
 *
 * Two tiers, one list. A built-in block is data only: the app draws it, it
 * cannot run code, and it is safe from any author. An `applet` block carries
 * its own picture (HTML that runs in a sandboxed frame, under a policy the
 * host writes into it that blocks its requests) and a data contract; the host still owns every word around it (title, labels,
 * note), so text stays translated, clamped and readable by a screen reader.
 */

const DAYS = Array.from({ length: 30 }, (_, i) => i + 1);
const CLICKS = [88, 94, 91, 102, 97, 70, 64, 110, 118, 121, 126, 171, 182, 177, 190, 188, 150, 141, 196, 203, 199, 210, 206, 171, 164, 215, 221, 218, 229, 224];

export const GOALS = [
  { id: "signups", label: "Signups" },
  { id: "traffic", label: "Traffic" },
  { id: "leads", label: "Leads" },
  { id: "revenue", label: "Revenue" },
];

export const FLOW_STAGES = [
  { label: "Search clicks", value: 4210 },
  { label: "Reached pricing", value: 1120 },
  { label: "Started signup", value: 240 },
  { label: "Signed up", value: 61 },
];

export const PACKS = [
  {
    id: "site-audit",
    title: "Your site audit",
    promise: "What is holding the site back in search, in the order to fix it.",
    author: { name: "Duct", handle: "duct" },
    version: "1.0",
    goals: ["signups", "traffic", "leads", "revenue"],
    needs: [],
    skill: "seo-audit",
    ask: "What should I fix on my site first?",
    cover: { type: "score", score: 62, problems: 2, notes: 3 },
    // The one report every new project already has: onboarding wrote it.
    ready: true,
  },
  {
    id: "search-growth",
    title: "Search growth",
    promise: "Clicks by day, the pages behind the change, and what to do next.",
    author: { name: "Duct", handle: "duct" },
    version: "0.1",
    goals: ["traffic", "signups", "leads"],
    needs: ["gsc"],
    skill: "search-growth-review",
    ask: "Why did organic clicks change this month?",
    cover: { type: "spark", series: CLICKS, value: "4,210", delta: "+34%", unit: "clicks" },
  },
  {
    id: "search-to-signup",
    title: "From search to signup",
    promise: "Where people who arrive from search drop out before signing up.",
    author: { name: "Duct", handle: "duct" },
    version: "0.1",
    goals: ["signups", "leads"],
    needs: ["gsc", "ga4"],
    skill: "search-to-signup",
    ask: "Where do search visitors drop out before signing up?",
    cover: { type: "applet", applet: "flow", data: { stages: FLOW_STAGES } },
  },
  {
    id: "revenue-truth",
    title: "Ads claimed, Stripe settled",
    promise: "What each ad platform says it sold, beside what was actually paid.",
    author: { name: "Duct", handle: "duct" },
    version: "0.1",
    goals: ["revenue"],
    needs: ["google_ads", "stripe"],
    skill: "revenue-reconciliation",
    ask: "How much of what ads claim did Stripe actually settle?",
    cover: {
      type: "pairs",
      pairs: [
        { label: "Google Ads", claimed: 2310, settled: 1402 },
        { label: "Meta Ads", claimed: 1180, settled: 960 },
        { label: "Organic", claimed: 640, settled: 655 },
      ],
    },
  },
  {
    id: "pages-that-convert",
    title: "Pages that bring people in",
    promise: "The ten pages that start the most visits, and which ones convert.",
    author: { name: "Duct", handle: "duct" },
    version: "0.1",
    goals: ["traffic", "leads"],
    needs: ["gsc", "ga4"],
    skill: "landing-page-ranking",
    ask: "Which pages bring in the most visitors, and which convert?",
    cover: { type: "rank", rows: [100, 78, 61, 44, 37, 22] },
  },
];

/**
 * The three packs Home shows for a goal: the audit first (it is the only one
 * that is real on day one), then the two that serve the goal, the ones the
 * project can already build ahead of the ones it cannot.
 */
export function packsForGoal(goalId, connected = []) {
  const can = (pack) => pack.needs.every((id) => connected.includes(id));
  const [audit, ...rest] = PACKS;
  const picked = rest
    .filter((p) => p.goals.includes(goalId))
    .sort((a, b) => Number(can(b)) - Number(can(a)))
    .slice(0, 2);
  return [audit, ...picked].map((pack) => ({
    ...pack,
    buildable: can(pack),
    missing: pack.needs.filter((id) => !connected.includes(id)),
  }));
}

export const PACK_DAYS = DAYS;
