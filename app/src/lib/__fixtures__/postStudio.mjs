// What Duct answers the Post studio app with (#963), for /preview, the fixture
// backend (scripts/shots/routes/apps.mjs) and the app's tests: `read_posts`
// for each state, and `postsDesk`, a project's posts that a press changes.
//
// Solo is the fictional budgeting app for freelancers of solo-story.mjs:
// nothing here is real. Every answer is in the tools' own shape. The posts,
// their words and the hours beside them are the approved design's, so a scene
// can be laid beside its board and read word for word. Today is Monday 11
// January in all of them, because the app takes its day from the answer.
//
// `POST_ART` is what each picture shows, by its reference: a scene draws it
// (nothing is fetched), and no picture is stored here.

const TODAY = "2027-01-11";
const uuid = (n) => `${String(n).padStart(8, "0")}-5a17-4000-8000-${String(n).padStart(12, "0")}`;

// The grounds the design's pictures are drawn on: `[ground, ink]`.
const PINE = ["#1F3B33", "#F3EEDF"];
const SAND = ["#EFE6D2", "#1F3B33"];
const AMBER = ["#E2A93B", "#23201A"];

/** What each picture shows: `{ headline, line, ground, ink, ratio, cover }`, by its asset's id. */
export const POST_ART = {};
let pictures = 0;
function picture(headline, [ground, ink], { line = "", ratio = 4 / 5, cover = false } = {}) {
  const id = uuid(50000 + ++pictures);
  POST_ART[id] = { headline, line, ground, ink, ratio, cover };
  return `duct://assets/${id}`;
}
const flip = ([ground, ink]) => [ink, ground];

/** A carousel's slides: its cover, then each `[headline, line]` on the two colours turned round. */
const slidesOf = (cover, tone, rest) => [
  { pictures: [picture(cover, tone, { cover: true })], composed: true, headline: cover, line: "" },
  ...rest.map(([headline, line = ""]) => ({ pictures: [picture(headline, flip(tone), { line })], composed: true, headline, line })),
];
const clipOf = (cover, tone, seconds) => {
  const still = picture(cover, tone, { ratio: 9 / 16, cover: true });
  return { file: `duct://assets/${uuid(90000 + pictures)}`, still, seconds, shape: "9:16" };
};

const instant = (day, time) => ({ at: `${day}T${time}:00+00:00`, day, time });
const ACCOUNT = { instagram: "@solobudget", tiktok: "@solobudget", linkedin: "@solo-budget" };
const accountsOf = (channels) => channels.map((channel) => ({ channel, handle: ACCOUNT[channel] || "@solobudget" }));

const row = (n, channels, kind, title, picture = null) => ({ post: uuid(n), channels: [].concat(channels), kind, title, picture });

/** A post in full, as it waits. `hour` is `[day, time, posts with numbers]`; under five of them the hour is a default. */
function draft(n, channels, kind, title, words, { hour, written, day = null, slides = [], video = null, hashtags = [], ...more }) {
  const codes = [].concat(channels);
  return {
    ...row(n, codes, kind, title, video?.still || slides[0]?.pictures[0] || null),
    words, words_cut: false, hashtags, replies: 0, slides, slides_total: slides.length, video, written, plan_day: day, changed: null,
    suggested: { ...instant(hour[0], hour[1]), reason: hour[2] >= 5 ? "history" : "default", posts: hour[2] },
    accounts: accountsOf(codes), accounts_total: codes.length, scheduler: "PostBridge", ...more,
  };
}
const set = (n, channels, kind, title, day, time, picture, more = {}) => ({
  ...row(n, channels, kind, title, picture), ...instant(day, time), accounts: accountsOf([].concat(channels)), accounts_total: [].concat(channels).length,
  scheduler: "PostBridge", accounts_are: "linked", awaiting_result: false, awaiting_why: null, ...more,
});
const out = (n, channel, kind, title, day, numbers, picture = null) => ({
  ...row(n, channel, kind, title, picture), ...instant(day, "09:00"),
  numbers: numbers && { views: numbers[0], likes: numbers[1], comments: numbers[2], shares: numbers[3] },
});

const RULE = draft(1, "instagram", "slideshow", "The 12% rule for tax money",
  "Every payment that lands, move 12% out the same day.\n\nNot 30%. Not “whatever is left”. 12% is not your tax rate. It is the amount you will not miss, so it is the amount you keep moving.\n\nSwipe for the one account that makes it stick. The full breakdown is in Solo.",
  {
    hour: ["2027-01-13", "09:00", 9], written: "2027-01-07", day: "2027-01-13", hashtags: ["#freelancetax", "#selfemployed", "#moneyhabits", "#solo"],
    slides: slidesOf("The 12% rule for tax money", PINE, [
      ["Move 12% the day a payment lands.", "The same day, before it looks like spending money."], ["Why 12, not 30?", "30% feels like a pay cut, so people stop by month two."],
      ["One account, no card.", "If you cannot tap it, you will not spend it."], ["Raise it two points a quarter.", "Until it covers the bill with a little left over."],
      ["Save this for the 25th.", "Solo moves the 12% for you when a payment lands."],
    ]),
  });
const WHY_TWELVE = draft(2, "linkedin", "text", "Why Solo starts the tax pot at 12%",
  "Every guide says to put 30% of each payment aside for tax. Solo starts you at 12%. People ask why.\n\nBecause 30% is the number people quit.\n\nIt makes the first month feel like a pay cut, so the transfers stop by the second. A smaller share, moved the day a payment lands, keeps going, and most people raise it themselves once it is a habit.\n\n12% is not your tax rate. It is the amount you will not miss.\n\nThe right number is the one you are still using in March.",
  { hour: ["2027-01-14", "08:00", 7], written: "2027-01-08", day: "2027-01-14" });
const LATE_EMAIL = draft(3, "tiktok", "video", "The email that gets a late invoice paid",
  "A late invoice is a calendar problem, not a relationship problem. One email gets it paid: no apology, no “just checking in”, a question with a date for an answer.",
  { hour: ["2027-01-15", "18:00", 4], written: "2027-01-09", day: "2027-01-15", hashtags: ["#freelancetips", "#latepayment", "#solo"], video: clipOf("The one email that gets a late invoice paid", AMBER, 24) });

const EXPENSES = {
  ...draft(4, "instagram", "slideshow", "What counts as a business expense, and what doesn’t",
    "If you would not have bought it without the business, it probably counts. If you would have bought it anyway, it probably does not.\n\nFive that surprise people, on the next slides.",
    {
      hour: ["2027-01-12", "09:00", 9], written: "2027-01-05", hashtags: ["#freelancetax", "#expenses", "#solo"],
      slides: slidesOf("What counts as a business expense, and what doesn’t", SAND, [
        ["Your phone bill", "The share you use for work counts."], ["Lunch alone", "Usually not. Lunch with a client, often."],
        ["That course", "Yes, if it is for the work you already do."], ["Your desk at home", "A share of the rent, if it is only for work."],
      ]),
    }),
  ...instant("2027-01-09", "09:00"), scheduler_said: "Instagram did not answer in time. Nothing was posted.",
};

const WEEK_OF_INCOME = set(11, "tiktok", "video", "A week of freelance income, in 20 seconds", "2027-01-14", "18:00", picture("A week of freelance income, in 20 seconds", SAND, { ratio: 9 / 16, cover: true }));
const JANUARY = set(12, "linkedin", "text", "What a freelancer’s January looks like", "2027-01-18", "08:00", null);
const GOING = [WEEK_OF_INCOME, JANUARY];

// Fourteen that went out, newest first: `[channel, title, day, numbers]`.
const KIND = { linkedin: "text", instagram: "slideshow", tiktok: "video" };
const WENT = [
  ["linkedin", "Your January tax bill, in one screen", "2027-01-10", null],
  ["instagram", "What a freelancer’s December looks like", "2027-01-08", [18412, 1104, 86, 240]],
  ["tiktok", "Stop saving “whatever is left”", "2027-01-06", [6204, 412, 19, 57]],
  ["linkedin", "Three numbers to check every Friday", "2027-01-04", [2940, 131, 22, 14]],
  ["instagram", "The invoice line that gets you paid a week sooner", "2026-12-30", [9700, 640, 41, 112]],
  ["tiktok", "A year of freelance income on one chart", "2026-12-28", [31200, 2410, 133, 508]],
  ["linkedin", "Why I pay myself on the 25th", "2026-12-23", [4120, 203, 37, 21]],
  ["instagram", "Five receipts you can stop keeping", "2026-12-21", [7310, 455, 28, 96]],
  ["tiktok", "The late-fee line, word for word", "2026-12-18", [12800, 902, 64, 187]],
  ["linkedin", "What to do the day a client pays late", "2026-12-16", [3380, 158, 29, 12]],
  ["instagram", "One account for tax, one for you", "2026-12-14", [5640, 318, 17, 73]],
  ["tiktok", "How much to set aside from a €2,000 invoice", "2026-12-11", [8920, 571, 45, 120]],
  ["linkedin", "The budgeting mistake I made for two years", "2026-12-09", [6030, 344, 58, null]],
  ["instagram", "Quarterly tax dates, on one card", "2026-12-07", [4810, 287, 12, 61]],
].map(([channel, title, day, numbers], i) => out(21 + i, channel, KIND[channel], title, day, numbers, channel === "linkedin" ? null : picture(title, i % 2 ? PINE : AMBER, { cover: true })));

// --- a project's posts ----------------------------------------------------------------------

const LIMITS = { waiting: 20, not_out: 5, going_out: 20 };
const LATEST = 3;
const ALL = 50;

/** `read_posts` over a project's posts, each list whole: counted, narrowed to a channel and cut as Duct cuts it. */
function readPosts(posts, { channel = null, went_out = "latest" } = {}) {
  const lists = { waiting: posts.waiting || [], not_out: posts.not_out || [], going_out: posts.going_out || [], went_out: posts.went_out || [] };
  const count = (on) => Object.fromEntries(["waiting", "going_out", "not_out", "went_out"].map((key) => [key === "went_out" ? "posted" : key, lists[key].filter(on).length]));
  const every = Object.values(lists).flat();
  const channels = [...new Set(every.flatMap((post) => post.channels))].map((code) => {
    const on = (post) => post.channels.includes(code);
    return { channel: code, posts: every.filter(on).length, ...count(on) };
  }).sort((a, b) => b.posts - a.posts);
  const on = (post) => !channel || post.channels.includes(channel);
  const cut = (key, most) => lists[key].filter(on).slice(0, most);
  return {
    status: every.length ? "posts" : "no_posts", today: TODAY, channel: channel || null, counts: count(on), channels,
    waiting: cut("waiting", LIMITS.waiting), not_out: cut("not_out", LIMITS.not_out), going_out: cut("going_out", LIMITS.going_out), went_out: cut("went_out", went_out === "all" ? ALL : LATEST),
  };
}

const usual = { waiting: [RULE, WHY_TWELVE, LATE_EMAIL], going_out: GOING, went_out: WENT };

/** The lead draft as Duct left it when she asked, beside the app, for it to be shorter (#981): 38 words for 53, and the last line gone. */
export const RULE_SHORTER = "Every payment that lands, move 12% out the same day.\n\n12% is not your tax rate. It is the amount you will not miss, so you keep moving it.\n\nSwipe for the one account that makes it stick.";
/** The mark a changed draft carries: who, when, and the reference Undo hands back. */
const changedBy = (n) => ({ by: "duct", edit: uuid(70000 + n), ...instant(TODAY, "08:05") });
const RULE_CHANGED = { ...RULE, words: RULE_SHORTER, changed: changedBy(1) };

// What a 2,000-character caption, five channels on one post, a word of 31
// letters and numbers in the millions do to the screen.
const LONG_TITLE = "Einkommensteuervorauszahlungen: the four dates, the three mistakes almost everybody makes in year one, and the one standing transfer that takes care of all of them before April";
const FIVE = ["instagram", "tiktok", "youtube", "linkedin", "facebook"];
const long = {
  not_out: [{
    ...draft(41, "instagram", "slideshow", "Rechnungsnummernkreise: why your invoice numbers cannot have gaps", "Gaps look like invoices somebody took out.", { hour: ["2027-01-13", "09:00", 9], written: "2027-01-03", slides: slidesOf("Rechnungsnummernkreise: why your invoice numbers cannot have gaps", AMBER, [["Gaps look like invoices taken out"], ["One series a year is enough"], ["Never use a number twice"]]) }),
    ...instant("2027-01-10", "09:00"),
    scheduler_said: "Instagram rejected the media: aspect ratio 9:16 is not supported for a carousel, supported ratios are 4:5 and 1:1 (error 2207026, media_id 17895695668004550_solobudgetapp_carousel_slide_3).",
  }],
  waiting: [
    draft(42, FIVE, "slideshow", LONG_TITLE, "Quarterly tax prepayments are four dates most freelancers learn about from a penalty letter.\n\nHere is the short version.\n\n1. The dates. March 10, June 10, September 10 and December 10. Put all four in your calendar today, with a reminder a week before each one.\n\n2. The amount. It is based on last year’s profit, not this year’s. A good year is followed by a bigger prepayment, even if this year is slower. That is the part that catches people.\n\n3. The first mistake: paying it from whatever is in the current account that week. Some quarters there is enough. Some quarters there is rent.\n\n4. The second mistake: treating the prepayment as the whole bill. It is an advance. The difference still comes due when you file.\n\n5. The third mistake: asking for a lower prepayment after one slow month. If the year recovers, the gap comes back with interest.\n\nWhat works is boring. Open one account with no card attached. Every time an invoice is paid, move a fixed share into it the same day. Start with 12% if 30% feels impossible: a small share you keep moving beats a big one you stop after a month. Raise it by two points every quarter until the account covers the prepayment with a little left over.\n\nThen set one standing transfer from that account for each of the four dates. You never decide again, and you never borrow from the tax money, because it is not in the account you spend from.\n\nIf you are in your first year and have no prepayments yet, do the same thing anyway. The first real bill covers a full year and arrives with next year’s first prepayment on top. People call it the double hit, and it is the most common reason a good first year ends in a loan.\n\nSave this for March 1. Solo sets the share, moves it when a payment lands and shows you the four dates on one screen, so the only thing left to do is check it once a quarter.\n\nWhat was your first prepayment surprise? Tell me below, the stranger the better.", {
      hour: ["2027-01-13", "09:00", 9], written: "2027-01-07", day: "2027-01-13",
      hashtags: ["#Einkommensteuervorauszahlung", "#freelancetax", "#selfemployed", "#quarterlytaxes", "#moneyhabits", "#solo", "#SteuernFürSelbstständige"],
      slides: slidesOf("Four dates. Three mistakes. One transfer.", PINE, [["March 10"], ["June 10"], ["September 10"], ["December 10"], ["Mistake one: paying from this week’s balance"], ["Mistake two: thinking the prepayment is the whole bill"], ["Mistake three: asking for less after one slow month"], ["One account, no card"], ["One standing transfer for each date"]]),
    }),
    draft(43, "youtube", "video", "Umsatzsteuervoranmeldung in four minutes", "Umsatzsteuervoranmeldung sounds like a punishment and takes four minutes once the numbers are in one place, which is the whole point of this video.", { hour: ["2027-01-14", "17:00", 2], written: "2027-01-08", day: "2027-01-14", video: clipOf("Umsatzsteuervoranmeldung in four minutes", AMBER, 238) }),
    draft(44, "twitter", "text", "Kleinunternehmerregelung, yes or no", "https://solobudget.app/blog/kleinunternehmerregelung-ja-oder-nein-eine-entscheidungshilfe-fuer-das-erste-jahr is the long answer. The short one: under €25,000 a year, usually yes.", { hour: ["2027-01-15", "12:30", 1], written: "2027-01-08", day: "2027-01-15" }),
    draft(45, "facebook", "slideshow", "A year of receipts in one shoebox", "A year of receipts in one shoebox is not a system. It is a deadline with a lid on it.", { hour: ["2027-01-18", "10:00", 0], written: "2027-01-08", day: "2027-01-18", slides: slidesOf("A year of receipts in one shoebox", SAND, [["Twelve envelopes beat one shoebox"], ["Photograph it the day you get it"], ["Solo files it for you"]]) }),
    WHY_TWELVE, LATE_EMAIL,
  ],
  going_out: [set(46, FIVE, "video", "Freelancerinnen-und-Freelancer-Steuerkalender, every date that costs money if you let it pass", "2027-01-12", "07:30", picture("Every date that costs money", PINE, { ratio: 9 / 16, cover: true })), ...GOING],
  went_out: [out(47, "tiktok", "video", "I asked 1,000,000 freelancers what they wish they had known about Einkommensteuervorauszahlungen in their first year", "2027-01-08", [1240000, 86400, 2310, 12900], picture("I asked 1,000,000 freelancers", SAND, { ratio: 9 / 16, cover: true })), ...WENT.slice(1)],
};

// The pictures a carousel can hold before it is finished, and two posts with something still to come.
const mixed = {
  waiting: [
    draft(51, "instagram", "slideshow", "Three corners of a freelancer’s desk", "What is on it, and what each thing costs a month.", {
      hour: ["2027-01-13", "09:00", 9], written: "2027-01-11", day: "2027-01-11",
      slides: [
        { pictures: [picture("", SAND)], composed: false, headline: "One account, no card.", line: "If you cannot tap it, you will not spend it." },
        { pictures: [picture("", PINE), picture("", AMBER), picture("", SAND), picture("", PINE)], composed: false, headline: "Four things that earn their place", line: "" },
        { pictures: [], composed: false, headline: "Start with the next payment.", line: "Solo moves it when it lands." },
        { pictures: [picture("A finished slide, taller than the card", PINE, { line: "It is shown whole, never cut.", ratio: 9 / 16 })], composed: true, headline: "A finished slide, taller than the card", line: "" },
        { pictures: [], composed: false, headline: "", line: "" },
      ],
    }),
    draft(52, "twitter", "text", "", "The first post of five. Each one stands on its own.", { hour: ["2027-01-12", "09:00", 3], written: "2027-01-04", replies: 4, words_cut: true, scheduler: null }),
    draft(53, "youtube", "video", "How I price a two-day job", "Three numbers, and the one I leave out.", { hour: ["2027-01-12", "09:00", 1], written: "2026-12-20" }),
  ],
};

// Posts whose time has passed: the scheduler was asked, or could not be.
const late = {
  going_out: [
    set(61, "tiktok", "video", "A week of freelance income, in 20 seconds", "2027-01-11", "07:00", WEEK_OF_INCOME.picture, { awaiting_result: true, awaiting_why: "unreachable" }),
    set(62, "linkedin", "text", "What a freelancer’s January looks like", "2027-01-11", "07:30", null, { awaiting_result: true, awaiting_why: "still_queued" }),
    set(63, "instagram", "slideshow", "One account for tax, one for you", "2027-01-11", "07:45", null, { awaiting_result: true, awaiting_why: "just_asked" }),
    set(64, "linkedin", "text", "Three numbers to check every Friday", "2027-01-19", "08:00", null, { at: null, day: null, time: null }),
  ],
  went_out: WENT,
};

/** A project's posts for each state, every list whole. */
export const POSTS = {
  waiting: usual, text: { ...usual, waiting: [WHY_TWELVE, RULE, LATE_EMAIL] }, video: { ...usual, waiting: [LATE_EMAIL, RULE, WHY_TWELVE] },
  clear: { ...usual, waiting: [] }, notOut: { ...usual, not_out: [EXPENSES] }, long, mixed, late, none: {},
  // Duct changed the lead draft's words from the chat beside the app.
  changed: { ...usual, waiting: [RULE_CHANGED, WHY_TWELVE, LATE_EMAIL] },
};

/** The first reading of each, as the app asks for it. */
export const POST_STUDIO = Object.fromEntries(Object.entries(POSTS).map(([name, posts]) => [name, readPosts(posts)]));

/** What Duct refuses with, by what went wrong: its sentence, its code, and what else the answer held. */
export const POST_REFUSALS = {
  failed: { error: "The tool failed.", code: "internal" },
  rateLimited: { error: "Too many calls; try again in 601 seconds.", code: "rate_limited", retry_after: 601 },
  signedOut: { error: "The call failed.", code: "signed_out" },
  turnedOff: { error: "You turned this off for this app. Turn it on under Access.", code: "turned_off" },
  noHost: { error: "This app is not open in Duct.", code: "no_host" },
  skipConsent: { error: "This app asks to skip a draft for you. Allow it in Duct, beside the app.", code: "needs_consent", permission: "skip" },
  takeConsent: { error: "This app asks to take a scheduled post back to a draft. Allow it in Duct, beside the app.", code: "needs_consent", permission: "unschedule" },
  notWaiting: { error: "That draft was already answered.", code: "not_waiting" },
  notScheduled: { error: "That post is not scheduled.", code: "not_scheduled" },
  alreadyOut: { error: "That post already went out. It is marked posted now.", code: "already_out" },
  notConnected: { error: "PostBridge is not connected any more, so the booking could not be cancelled. The post is still scheduled.", code: "not_connected" },
  schedulerFailed: { error: "PostBridge did not cancel the booking. The post is still scheduled.", code: "scheduler_failed", why: "unreachable" },
  notFound: { error: "That post is not in this project any more.", code: "not_found" },
  restoreConsent: { error: "This app asks to put back a draft's words from before Duct changed them. Allow it in Duct, beside the app.", code: "needs_consent", permission: "restore" },
  changedSince: { error: "Those words were changed again since, so they stay as they are.", code: "changed_since" },
};

const bare = ({ post, channels, kind, title, picture: shown }) => ({ post, channels, kind, title, picture: shown });
const rowSet = (post, at) => ({ ...bare(post), ...at, accounts: post.accounts, accounts_total: post.accounts_total, scheduler: "PostBridge", accounts_are: "linked", awaiting_result: false, awaiting_why: null });

/**
 * A project whose posts change as the person answers them: what the tools do,
 * with no backend. `read(args)`, `skip({ post, reason })`,
 * `takeBack({ post })` and `restore({ post, edit })` answer as Duct does, or
 * throw one of `POST_REFUSALS`; `find(post)` and `publish(post, iso)` are the
 * publish dialog's half. `change(post, words)` is Duct, in the chat beside the
 * app, saving new words over a waiting draft's: it keeps the old ones for `restore`.
 */
export function postsDesk(start) {
  const posts = Object.fromEntries(Object.entries(start).map(([key, list]) => [key, [...list]]));
  const take = (key, reference) => {
    const at = (posts[key] || []).findIndex((post) => post.post === reference);
    return at < 0 ? null : posts[key].splice(at, 1)[0];
  };
  const find = (reference) => [...(posts.waiting || []), ...(posts.not_out || [])].find((post) => post.post === reference) || null;
  // What a post was before it was scheduled, so taking it back gives all of it again.
  const whole = new Map([[WEEK_OF_INCOME.post, draft(11, "tiktok", "video", WEEK_OF_INCOME.title, "Monday nothing. Tuesday nothing. Wednesday three invoices at once. This is why a freelancer budgets by the month, not the week.", { hour: ["2027-01-14", "18:00", 4], written: "2027-01-04", day: "2027-01-14", video: { file: `duct://assets/${uuid(90011)}`, still: WEEK_OF_INCOME.picture, seconds: 20, shape: "9:16" } })]]);
  // The words a draft had before each change of Duct's, by the change's reference.
  const earlier = new Map((posts.waiting || []).filter((post) => post.changed).map((post) => [post.changed.edit, RULE.words]));
  let edits = 0;
  const swap = (reference, to) => { posts.waiting = (posts.waiting || []).map((post) => (post.post === reference ? to(post) : post)); };
  return {
    find,
    read: (args = {}) => readPosts(posts, args),
    change(reference, words) {
      const was = (posts.waiting || []).find((post) => post.post === reference);
      if (!was) return null;
      const changed = changedBy(100 + ++edits);
      earlier.set(changed.edit, was.words);
      swap(reference, (post) => ({ ...post, words, changed }));
      return changed;
    },
    restore({ post: reference, edit }) {
      const now = (posts.waiting || []).find((post) => post.post === reference);
      if (!now) throw POST_REFUSALS.notWaiting;
      if (now.changed?.edit !== edit || !earlier.has(edit)) throw POST_REFUSALS.changedSince;
      swap(reference, (post) => ({ ...post, words: earlier.get(edit), changed: null }));
      earlier.delete(edit);
      return { post: reference, state: "waiting", channels: now.channels, plan_day: now.plan_day, restored: true };
    },
    skip({ post: reference, reason }) {
      const post = take("waiting", reference);
      if (!post) throw POST_REFUSALS.notWaiting;
      return { post: reference, state: "skipped", channels: post.channels, plan_day: post.plan_day, reason, learned: true };
    },
    takeBack({ post: reference }) {
      const post = take("going_out", reference);
      if (!post) throw POST_REFUSALS.notScheduled;
      const [day, time] = post.day ? [post.day, post.time] : [TODAY, "09:00"];
      const back = whole.get(reference) || draft(0, post.channels, post.kind, post.title, "", { hour: [day, time, 0], written: TODAY, post: reference, picture: post.picture });
      posts.waiting = [...(posts.waiting || []), back].sort((a, b) => a.written.localeCompare(b.written));
      return { post: reference, state: "waiting", channels: post.channels, plan_day: back.plan_day, cancelled: true };
    },
    publish(reference, iso) {
      const post = take("waiting", reference) || take("not_out", reference);
      if (!post) return null;
      whole.set(reference, post);
      const at = iso ? instant(iso.slice(0, 10), iso.slice(11, 16)) : instant(TODAY, "08:00");
      if (iso) posts.going_out = [...(posts.going_out || []), rowSet(post, at)].sort((a, b) => String(a.at).localeCompare(String(b.at)));
      else posts.went_out = [{ ...bare(post), ...at, numbers: null }, ...(posts.went_out || [])];
      return post;
    },
  };
}
