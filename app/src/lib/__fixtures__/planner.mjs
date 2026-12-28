// What Duct answers the Planner app's `read_plans` with (#962), for /preview,
// the fixture backend (scripts/shots/routes/apps.mjs) and the app's tests.
//
// Solo is the fictional budgeting app for freelancers of solo-story.mjs:
// nothing here is real. Every answer is in the tool's own shape, and a plan is
// written here as one short line a post; `planAnswer` counts it and lays it
// out as the backend does. Today is Monday 11 January in all of them, because
// the app takes its day from the answer and never from the clock.
//
// Two kinds of plan: the ones the app was designed with, which skip days, and
// `everyDay` and `picked`, which hold a post for each date with none left out,
// as the planner agent writes them.

const TODAY = "2027-01-11";
const DAY_MS = 86400000;
const at = (day) => Date.parse(`${day}T00:00:00Z`);
const plus = (day, n) => new Date(at(day) + n * DAY_MS).toISOString().slice(0, 10);
const uuid = (n) => `${String(n).padStart(8, "0")}-5a17-4000-8000-${String(n).padStart(12, "0")}`;

const KIND = { linkedin: "text", twitter: "text", facebook: "text", instagram: "slideshow", tiktok: "video", youtube: "video" };

/** One post: `[day, channel(s), topic, state, more]`; `more` overrides any field of its row. */
function row([day, channels, topic, state, more = {}], i, seed) {
  const codes = [].concat(channels);
  const written = ["posted", "approved", "drafted"].includes(state);
  return {
    number: i + 1, day, channels: codes, kind: KIND[codes[0]] || "text", topic, state,
    not_out_because: state === "not_out" ? "day_passed" : null, at: null, time: null, awaiting_result: false,
    source: null, changed: null, post: written ? uuid(seed * 100 + i + 1) : null, ...more,
  };
}

const COUNTED = { posted: "posted", not_out: "not_out", skipped: "skipped" };
function counts(rows) {
  const out = { total: rows.length, posted: 0, not_out: 0, to_go: 0, skipped: 0 };
  for (const one of rows) out[COUNTED[one.state] || "to_go"] += 1;
  return out;
}

const WHY = {
  built_on: "Posts with a real example from your own work get saved more than tips do.",
  best_times: "Weekdays at 9:00 and Saturdays at 18:00, from your last 20 posts.",
  judged_on: "intent",
  tries_out: "One topic as a short video and as a carousel, to see which does better.",
  // By channel: what it leans on or tries, why in the plan's words, and how it stands.
  channels: {
    linkedin: { leans: "they got the most replies", standing: "leads" },
    instagram: { leans: "they got saved the most", standing: "holds" },
    tiktok: { tries: "", standing: "untested" },
  },
};
const NO_WHY = { built_on: "", best_times: "", judged_on: "", tries_out: "", channels: {} };

function whyFor(why, rows) {
  const codes = [...new Set(rows.map((one) => one.channels[0]))];
  return {
    ...why,
    channels: codes.map((channel) => {
      const mine = rows.filter((one) => one.channels[0] === channel);
      const kinds = [...new Set(mine.map((one) => one.kind))].map((kind) => ({ kind, posts: mine.filter((one) => one.kind === kind).length }));
      const { leans, tries, standing = null } = why.channels[channel] || {};
      const bet = (reason) => ({ kind: kinds[0].kind, reason });
      return { channel, posts: mine.length, kinds, leans_on: leans === undefined ? null : bet(leans), tries: tries === undefined ? [] : [bet(tries)], standing, change: 0 };
    }),
  };
}

/** A `status: "plan"` answer. `others` are the menu's further plans, `seed` keeps one answer's ids apart from another's. */
function planAnswer({ seed, name, from, to, posts, why = WHY, others = [], today = TODAY }) {
  const rows = posts.map((post, i) => row(post, i, seed));
  const state = to < today ? "ended" : from > today ? "upcoming" : "current";
  const days = (at(to) - at(from)) / DAY_MS + 1;
  const plan = { id: uuid(seed), name, first_day: from, last_day: to, state, counts: counts(rows) };
  const plans = [plan, ...others].sort((a, b) => (a.first_day < b.first_day ? 1 : -1));
  const lastDay = plans.map((one) => one.last_day).sort().at(-1);
  const channels = [...new Set(rows.map((one) => one.channels[0]))].map((channel) => ({ channel, ...counts(rows.filter((one) => one.channels[0] === channel)) }));
  return {
    status: "plan", day: today, plans, plans_total: plans.length, new_plan_from: lastDay < today ? today : plus(lastDay, 1),
    plan: {
      ...plan, channels, rows, why: whyFor(why, rows),
      week: state === "current" ? { number: Math.floor((at(today) - at(from)) / DAY_MS / 7) + 1, of: Math.ceil(days / 7) } : null,
      next_to_write: rows.find((one) => one.state === "to_write" && one.day >= today)?.number ?? null,
    },
  };
}

/** A plan as the menu lists it, not open. */
const listed = (n, name, first_day, last_day, state, total, posted, not_out = 0) => ({
  id: uuid(n), name, first_day, last_day, state, counts: { total, posted, not_out, to_go: total - posted - not_out, skipped: 0 },
});
const DECEMBER = listed(901, "The December launch", "2026-12-14", "2026-12-27", "ended", 10, 8, 2);
const FIRST = listed(902, "First plan", "2026-11-30", "2026-12-13", "ended", 7, 5, 2);

const RELEASED = { source: { kind: "pull_request", title: "tax pots", more: 0 } };
const NINE = { time: "09:00", at: "2027-01-11T08:00:00+00:00" };

const week = planAnswer({
  seed: 1, name: "Two weeks of posts", from: "2027-01-04", to: "2027-01-17", others: [DECEMBER, FIRST],
  posts: [
    ["2027-01-04", "linkedin", "Why I stopped quoting by the hour", "posted"],
    ["2027-01-05", "instagram", "5 costs freelancers forget to claim", "posted"],
    ["2027-01-07", "tiktok", "My tax pot in 30 seconds", "posted"],
    ["2027-01-08", "instagram", "What a late invoice really costs", "not_out"],
    ["2027-01-09", "linkedin", "The month I earned nothing", "posted"],
    ["2027-01-11", "linkedin", "What I’d tell myself in year one", "approved", NINE],
    ["2027-01-12", "instagram", "Your first freelance budget in 5 steps", "drafted", { changed: "2027-01-09" }],
    ["2027-01-13", "linkedin", "The email that got three late invoices paid", "to_write"],
    ["2027-01-15", "tiktok", "Tax pots are here: set one up in a minute", "to_write", RELEASED],
  ],
});

const done = planAnswer({
  seed: 2, name: "Three weeks of posts", from: "2027-01-04", to: "2027-01-24",
  posts: [
    ["2027-01-04", "linkedin", "Why I stopped quoting by the hour", "posted"],
    ["2027-01-06", "instagram", "5 costs freelancers forget to claim", "posted"],
    ["2027-01-08", "tiktok", "My tax pot in 30 seconds", "posted"],
    ["2027-01-09", "linkedin", "The month I earned nothing", "posted"],
    ["2027-01-14", "instagram", "Your first freelance budget in 5 steps", "approved", NINE],
    ["2027-01-16", "tiktok", "Tax pots are here: set one up in a minute", "drafted"],
    ["2027-01-18", "linkedin", "The email that got three late invoices paid", "to_write"],
    ["2027-01-20", "instagram", "What a late invoice really costs", "to_write"],
    ["2027-01-22", "linkedin", "What I’d tell myself in year one", "to_write"],
  ],
});

const ended = planAnswer({
  seed: 3, name: "Two weeks of posts", from: "2026-12-28", to: "2027-01-10", others: [DECEMBER],
  posts: [
    ["2026-12-28", "linkedin", "What last year taught me about pricing", "posted"],
    ["2026-12-30", "instagram", "Close your books in an afternoon", "posted"],
    ["2027-01-01", "tiktok", "One money habit for the new year", "not_out"],
    ["2027-01-02", "linkedin", "Why I raise my rates every January", "posted"],
    ["2027-01-04", "linkedin", "Why I stopped quoting by the hour", "posted"],
    ["2027-01-06", "instagram", "5 costs freelancers forget to claim", "posted"],
    ["2027-01-08", "instagram", "What a late invoice really costs", "not_out"],
    ["2027-01-09", "tiktok", "My tax pot in 30 seconds", "posted"],
    ["2027-01-10", "linkedin", "The month I earned nothing", "posted"],
  ],
});

// Thirty days on six channels, two posts on some days, and every length a model writes.
const LONG_TOPIC = "What nobody tells you about quarterly estimated tax payments when half your clients pay sixty days late and the other half pay in a currency your bank converts at whatever rate it likes that morning";
const [LI, IG, TT, YT, X, FB] = ["linkedin", "instagram", "tiktok", "youtube", "twitter", "facebook"];
const long = planAnswer({
  seed: 4, name: "Thirty days of posts for the spring tax deadline, on every channel we have and two we only just opened", from: "2027-01-04", to: "2027-02-02",
  others: [listed(903, "Steuererklärungsvorbereitungswoche", "2027-02-03", "2027-02-09", "upcoming", 6, 0), DECEMBER],
  posts: [
    [0, LI, "Why I stopped quoting by the hour", "posted"], [0, X, "5 costs freelancers forget to claim", "not_out"], [1, IG, "My tax pot in 30 seconds", "not_out"],
    [2, TT, "The month I earned nothing", "posted"], [3, LI, "Your first freelance budget in 5 steps", "not_out"], [4, YT, "What a late invoice really costs", "not_out"],
    [5, FB, "Tax pots are here: set one up in a minute", "not_out"], [6, X, "The email that got three late invoices paid", "posted"],
    [7, LI, "#freelancerbookkeepingmistakesiwishiknewaboutbeforemyfirsttaxreturn", "to_write"],
    [7, [IG, FB], LONG_TOPIC, "to_write", { source: { kind: "pull_request", title: "invoices in three currencies", more: 0 } }],
    [8, TT, "Selbstständigkeitserklärungsformular: wie man es in zehn Minuten ausfüllt", "approved", { time: "18:30", at: "2027-01-12T17:30:00+00:00" }],
    [9, LI, "What I’d tell myself in year one", "to_write", { changed: "2027-01-09" }], [9, X, "Rates", "drafted"], [9, TT, "A client asked for a discount. This is what I sent back.", "to_write"],
    [11, YT, "How much to keep for tax, by country", "to_write"], [12, FB, "Three invoices, three currencies, one afternoon", "to_write"],
    [14, LI, "The spreadsheet I used before Solo", "to_write"], [15, IG, "Why your January feels broke", "to_write"], [17, TT, "One question to ask before you take a retainer", "to_write"],
    [18, X, "What a good month hides", "to_write"], [21, LI, "The case for paying yourself a salary", "to_write"], [23, IG, "A budget that survives a bad quarter", "to_write"],
    [25, YT, "What my accountant wishes I did weekly", "to_write"], [28, LI, "The year in six numbers", "to_write"], [29, FB, "The receipt I almost threw away", "to_write"],
  ].map(([n, ...rest]) => [plus("2027-01-04", n), ...rest]),
  why: {
    built_on: "People file late because the form scares them, so every post takes one line of the form and shows the number that goes in it.",
    best_times: "Dienstags und donnerstags um 7:30 Uhr, mitteleuropäische Zeit, and Sunday evenings after 20:00.",
    judged_on: "engagement",
    tries_out: "Whether a short video on two new channels earns its place beside the text posts.",
    channels: {
      linkedin: { leans: "they got the most replies", standing: "leads" }, instagram: { leans: "they got saved the most", standing: "leads" },
      tiktok: { leans: "half the views of last month", standing: "trails" }, youtube: { tries: "", standing: "untested" },
      twitter: { leans: "few replies, many clicks", standing: "holds" }, facebook: { tries: "", standing: "untested" },
    },
  },
});

// A post for every date, as the planner agent writes a plan. Friday's was approved and the channel would not
// take it; this morning's was due and nobody has said whether it went; one was discarded, one was drafted and
// its day went by.
const everyDay = planAnswer({
  seed: 5, name: "Two weeks of posts", from: "2027-01-05", to: "2027-01-18", others: [listed(904, "Launch week", "2027-01-19", "2027-01-25", "upcoming", 7, 0)],
  posts: [
    [LI, "Three things I stopped putting in proposals", "posted"], [IG, "What I charge for, and what I don’t", "posted"], [TT, "A Saturday reset for your numbers", "skipped"],
    [IG, "What a late invoice really costs", "not_out", { not_out_because: "refused", post: uuid(504) }], [LI, "The question I ask before every project", "posted"],
    [TT, "The month I earned nothing", "drafted"], [LI, "What I’d tell myself in year one", "approved", { ...NINE, awaiting_result: true }],
    [IG, "Your first freelance budget in 5 steps", "drafted"], [LI, "The email that got three late invoices paid", "to_write"],
    [TT, "Tax pots are here: set one up in a minute", "to_write", { source: { kind: "release", title: "tax pots", more: 1 } }], [LI, "One rate for every client?", "to_write"],
    [IG, "The five-minute Friday close", "to_write"], [TT, "What I do when a client goes quiet", "to_write"], [LI, "The rule I use for deposits", "to_write"],
  ].map((post, i) => [plus("2027-01-05", i), ...post]),
});

const picked = {
  ...planAnswer({
    seed: 904, name: "Launch week", from: "2027-01-19", to: "2027-01-25", why: NO_WHY,
    others: [listed(5, "Two weeks of posts", "2027-01-05", "2027-01-18", "current", 14, 3, 1)],
    posts: [
      [LI, "Tax pots, in one picture", "to_write"], [IG, "Before and after a tax pot", "to_write"], [TT, "Set one up with me", "to_write"], [LI, "Why we built it", "to_write"],
      [IG, "Four questions people asked", "to_write"], [TT, "One week in", "to_write"], [LI, "What we changed after launch", "to_write"],
    ].map((post, i) => [plus("2027-01-19", i), ...post]),
  }),
};

const plansFrom = (voice, topics, accounts) => ({
  status: "no_plan", day: TODAY,
  plans_from: {
    ready: [voice, topics.length, accounts.length].filter(Boolean).length, total: 3,
    voice: { ready: Boolean(voice), text: voice }, topics: { ready: topics.length > 0, count: topics.length, names: topics.slice(0, 5) },
    accounts: { ready: accounts.length > 0, count: accounts.length, channels: accounts },
  },
});

export const PLANNER = {
  week, done, ended, long, everyDay, picked,
  /** Two of the three things a plan is made from are there; then none of them; then all. */
  noPlan: plansFrom("Practical, warm, a little dry", [], [LI, IG, TT]),
  noPlanBare: plansFrom("", [], []),
  noPlanReady: plansFrom("Practical, warm, a little dry", ["Irregular income", "Getting paid", "Tax without fear", "Pricing", "Behind the app", "Clients"], [LI]),
};

export const PLANNER_REFUSALS = {
  failed: { code: "failed", error: "The call failed." },
  rateLimited: { code: "rate_limited", error: "Too many calls; try again in 601 seconds.", retry_after: 601 },
  turnedOff: { code: "turned_off", error: "You turned this off for this app. Turn it on under Access." },
  notFound: { code: "not_found", error: "That plan is not in this project any more." },
  signedOut: { code: "signed_out", error: "The call failed." },
};
