// Planner's rules and words, with nothing drawn: which screen it is on, how
// the plan is going in one sentence, which rows are this week's, what each
// row's button does, the boxes of the whole plan, why the plan is what it is,
// and every request a button types into Canvas.
//
// Kept apart from the components so each rule is one plain function: the
// app's unit tests call them with the answers Duct can give and check what
// follows.
//
// What Duct answers is its own contract (the tool named read_plans):
//   { status: "plan", day, plans, plans_total, new_plan_from, plan }
//   { status: "no_plan", day, plans_from }
// and a refusal carries a code. `day` is today as Duct used it, and every
// "today" here is that one. Every field is read defensively: a plan may be
// old, hold a row with no date, or run every day with no gaps.
//
// The words are the approved design's. Each line says who did it, so nothing
// reads as posted without her, and nobody is blamed for a day that went by.

/** What an answer says happened. */
export const STATUS = { plan: "plan", noPlan: "no_plan" };

/** The refusal codes the app words itself; any other is Duct's fault, said plainly. */
export const CODE = { noHost: "no_host", turnedOff: "turned_off", rateLimited: "rate_limited", signedOut: "signed_out", notFound: "not_found" };

/** Every screen the app has. One is on at a time (`screenOf`). */
export const VIEW = { cover: "cover", reading: "reading", plan: "plan", noPlan: "no_plan", turnedOff: "turned_off", failed: "failed" };

/** Where a plan stands against today. */
export const PLAN = { current: "current", upcoming: "upcoming", ended: "ended" };
const PLAN_WORDS = { current: "Current", upcoming: "Upcoming", ended: "Ended" };

/** Where a post stands. */
export const POST = { posted: "posted", approved: "approved", drafted: "drafted", toWrite: "to_write", notOut: "not_out", skipped: "skipped" };
/** The short word for each, which the marks of the whole plan are explained with. */
export const POST_WORDS = { posted: "Posted", approved: "Approved", drafted: "Drafted", to_write: "To write", not_out: "Didn’t go out", skipped: "Skipped" };

/** What a row's button does. */
export const DO = { open: "open", draft: "draft", fit: "fit" };
export const DO_WORDS = { open: "Open the post", draft: "Draft this post", fit: "Fit it back in" };

/** The pages of Duct the app may ask its host to open. */
export const OPEN = { post: "post", fromWork: "plan_from_work" };

/** The channels a plan can be on, by Duct's code: the only names a request may hold. */
export const CHANNELS = {
  linkedin: "LinkedIn", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", twitter: "X", facebook: "Facebook",
  threads: "Threads", bluesky: "Bluesky", pinterest: "Pinterest", google_business: "Google Business", blog: "Blog", wordpress: "WordPress",
};
/** Said after "on": a blog is a place of hers, not a network's name. */
const ON_CHANNEL = { blog: "my blog" };

const KINDS = { text: ["text post", "text posts"], slideshow: ["carousel", "carousels"], video: ["short video", "short videos"], image: ["picture", "pictures"] };

/** Said under a button that types a request, and when Canvas or a page did not open. */
export const ASK_NOTE = "It types the request into Canvas. You decide whether to send it.";
export const CANVAS_CLOSED = "Canvas didn’t open. Open Canvas from the menu on the left and ask Duct for this there.";
export const PAGE_CLOSED = "That page didn’t open. You’ll find it in Content Studio, in the menu on the left.";

/** Posts from earlier weeks shown above this week; the rest are counted and stay in the whole plan. */
export const MAX_LEFT = 3;
/** Posts named in one day's box of the whole plan. */
export const MAX_CHIPS = 2;
/** The most weeks the whole plan draws: a plan is a month or so, and one odd date must not draw a year. */
export const MAX_WEEKS = 12;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const WEEK = 7;
const DAY_MS = 86400000;

const text = (value) => (typeof value === "string" ? value.trim() : "");
const list = (value) => (Array.isArray(value) ? value : []);
const whole = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
const many = (n, one, other) => `${n} ${n === 1 ? one : other}`;
const percent = (part, all) => (all > 0 ? Math.min(100, (100 * part) / all) : 0);
const own = (table, key) => (typeof key === "string" && Object.hasOwn(table, key) ? table[key] : "");

// --- days -------------------------------------------------------------------------------
// A day is "YYYY-MM-DD" and nothing else, counted in days since 1970 where it is compared.

const DAY = /^\d{4}-(\d{2})-(\d{2})$/;

/** A day as a number, or null for anything that is not a real one. */
function dayNumber(value) {
  if (typeof value !== "string" || !DAY.test(value)) return null;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(value) ? at / DAY_MS : null;
}
const dayAt = (number) => new Date(number * DAY_MS).toISOString().slice(0, "YYYY-MM-DD".length);
// 1 January 1970 was a Thursday, the fourth day of a week that starts on Monday.
const weekdayOf = (number) => (number + 3) % WEEK;
const mondayOf = (number) => number - weekdayOf(number);

/** The reader's own day, which Duct works out "today" from. */
export function localDay(now = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** The reader's time zone, which decides the day and the hour a post goes out. */
export function localZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

/** "Jan 8", or "" for what is not a day. */
export function shortDay(value) {
  if (dayNumber(value) === null) return "";
  const [, month, day] = value.match(DAY);
  return `${MONTHS[Number(month) - 1]} ${Number(day)}`;
}
/** "Friday". */
export function weekday(value) {
  const number = dayNumber(value);
  return number === null ? "" : WEEKDAYS[weekdayOf(number)];
}
/** "Jan 4 to Jan 17", or "" for a plan with no dates. */
export function period(plan) {
  const [first, last] = [shortDay(plan?.first_day), shortDay(plan?.last_day)];
  return first && last && first !== last ? `${first} to ${last}` : first || last;
}
/** "9:00" from "09:00". */
const clock = (time) => (/^\d{2}:\d{2}$/.test(time || "") ? time.replace(/^0/, "") : "");

// --- names ------------------------------------------------------------------------------

export const channelName = (code) => own(CHANNELS, code);
export const kindWord = (kind, n = 1) => own(KINDS, kind)[n === 1 ? 0 : 1] || "";
export const planName = (plan) => text(plan?.name) || "Content plan";
const channelsOf = (row) => list(row?.channels).filter((code) => channelName(code));

/** "Instagram and Facebook". */
function named(names) {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] || "";
}

// What a planned post came from, by Duct's code. Anything else, one it does not know included, is her work.
const RELEASED = new Set(["pull_request", "release", "commit", "docs_change"]);
/** "From what you released: tax pots". The title is a stranger's text, drawn and never asked with. */
export function sourceWords(source) {
  const title = text(source?.title);
  if (!title) return "";
  const more = whole(source.more);
  return `${RELEASED.has(source.kind) ? "From what you released" : "From your work"}: ${title}${more ? `, and ${more} more` : ""}`;
}

/** Where a post stands, in the row's words. A post whose time went by with no word back is not said to be going out. */
export function statusWords(row) {
  const at = clock(row?.time);
  if (row?.state === POST.approved) {
    if (row.awaiting_result) return at ? `Was due at ${at}` : POST_WORDS.approved;
    return at ? `Approved · goes out ${at}` : POST_WORDS.approved;
  }
  if (row?.state === POST.drafted) return "Drafted · waiting for your yes";
  return own(POST_WORDS, row?.state) || POST_WORDS.to_write;
}

/** What a row's button does, or "" for none. A post that was deleted has nothing to open. */
export function actionOf(row) {
  if (text(row?.post) && row.state !== POST.skipped) return DO.open;
  if (row?.state === POST.toWrite && draftRequest(row)) return DO.draft;
  return row?.state === POST.notOut && row.not_out_because === "day_passed" && refitRequest(row) ? DO.fit : "";
}

// --- the plan, as the screen is drawn from it ----------------------------------------------

/** Every row, read once: its day as a number beside what the answer says. */
function rowsOf(plan) {
  return list(plan?.rows).filter((row) => row && typeof row === "object").map((row) => ({ ...row, at_day: dayNumber(row.day) }));
}

function countsOf(from) {
  const { total, posted, not_out, to_go, skipped } = from?.counts || from || {};
  return { total: whole(total), posted: whole(posted), notOut: whole(not_out), toGo: whole(to_go), skipped: whole(skipped) };
}

/** The posts that did not go out, as the first half of the headline. A weekday is only a name for a recent day. */
function lapsed(rows, notOut, today, next) {
  const [only] = rows.filter((row) => row.state === POST.notOut);
  // "Wednesday's didn't go out, and Wednesday's is next" would name two days with one word.
  const clear = notOut === 1 && only?.at_day != null && only.at_day >= mondayOf(today) - WEEK && only.at_day <= today && weekday(only.day) !== weekday(next.day);
  if (clear) return `${only.at_day === today ? "Today" : weekday(only.day)}’s post didn’t go out`;
  return `${NUMBER_WORDS[notOut] || notOut} ${notOut === 1 ? "post" : "posts"} didn’t go out`;
}

/** "4 of 9 are out, each one approved by you. 1 didn't go out, 4 to go." */
function countLine({ total, posted, notOut, toGo, skipped }) {
  if (!total) return "";
  const out = !posted ? `None of ${total} are out yet.` : posted === 1 ? `1 of ${total} is out, approved by you.` : `${posted} of ${total} are out, each one approved by you.`;
  const rest = [notOut && `${notOut} didn’t go out`, toGo && `${toGo} to go`, skipped && `${skipped} skipped`].filter(Boolean).join(", ");
  return rest ? `${out} ${rest}.` : out;
}

/** What an ended plan still holds: a draft whose day went by can be approved yet. */
function leftOver(rows) {
  const drafted = rows.filter((row) => row.state === POST.drafted).length;
  const approved = rows.filter((row) => row.state === POST.approved).length;
  return [drafted && `${drafted} ${drafted === 1 ? "waits" : "wait"} for your yes, in Content Studio.`, approved && `${approved} approved, with no word back yet.`].filter(Boolean).join(" ");
}

/**
 * The card's words: `{ pill, headline, sub, ring }`. `next` is this week's
 * first post to write, or undefined.
 */
function leadOf({ plan, rows, today, next, counts }) {
  const { total, posted, notOut } = counts;
  const ring = {
    value: posted, unit: plan.state === PLAN.ended ? `of ${total} went out` : `of ${total} posted`,
    label: `${posted} of ${total} posted${notOut ? `, ${notOut} didn’t go out` : ""}`,
    posted: percent(posted, total), notOut: percent(notOut, total),
  };
  if (plan.state === PLAN.ended) {
    const end = dayNumber(plan.last_day);
    const when = end === null ? "" : today - end < WEEK ? ` on ${weekday(plan.last_day)}` : ` on ${weekday(plan.last_day)}, ${shortDay(plan.last_day)}`;
    return { ring, pill: PLAN_WORDS.ended, headline: `This plan ended${when}.`, sub: [`${posted} of ${total} went out.`, notOut && `${notOut} didn’t.`, leftOver(rows)].filter(Boolean).join(" ") };
  }
  const sub = countLine(counts);
  if (plan.state === PLAN.upcoming) {
    const starts = shortDay(plan.first_day);
    return { ring, sub, pill: PLAN_WORDS.upcoming, headline: starts ? `This plan starts on ${weekday(plan.first_day)}, ${starts}.` : "This plan has no dates." };
  }
  const { number, of } = plan.week || {};
  const pill = whole(number) && whole(of) ? `Week ${number} of ${of}` : PLAN_WORDS.current;
  if (next) {
    const whose = next.at_day === today ? "today’s" : `${weekday(next.day)}’s`;
    return { ring, sub, pill, headline: notOut ? `${lapsed(rows, notOut, today, next)}, and ${whose} is next.` : `${whose[0].toUpperCase()}${whose.slice(1)} post is next.` };
  }
  const ahead = rows.find((row) => (row.state === POST.approved || row.state === POST.drafted) && row.at_day > today && row.at_day < mondayOf(today) + 2 * WEEK);
  // Within a week a weekday is enough; past it, the same name would be read as the nearer day.
  const coming = ahead && (ahead.at_day - today < WEEK ? weekday(ahead.day) : `${weekday(ahead.day)}, ${shortDay(ahead.day)}`);
  return { ring, sub, pill, headline: `Nothing to write today.${coming ? ` Next post: ${coming}.` : ""}` };
}

/** A bar a channel: `{ channel, name, posted, notOut, note }`, the first two as shares of its posts. */
export function channelBars(plan) {
  return list(plan?.channels).filter((one) => channelName(one?.channel)).map((one) => {
    const { total, posted, notOut } = countsOf(one);
    return { channel: one.channel, name: channelName(one.channel), posted: percent(posted, total), notOut: percent(notOut, total), note: `${posted} of ${total} posted${notOut ? `, ${notOut} didn’t go out` : ""}` };
  });
}

/** A day as it is headed: "Today" or "Fri", over its date. */
const dayMark = (day, isToday) => ({ isToday, dow: isToday ? "Today" : weekday(day).slice(0, 3), date: shortDay(day) });

/** One row as it is drawn. `next` marks the one filled button, `quiet` a week that is not on yet. */
function shown(row, { today, next, quiet }) {
  const channels = channelsOf(row);
  const act = actionOf(row);
  return {
    number: row.number, channels, post: row.post, day: row.day, state: row.state,
    ...dayMark(row.day, row.at_day === today),
    where: named(channels.map(channelName)), kind: row.kind, kindWord: kindWord(row.kind), topic: text(row.topic) || "No topic yet",
    source: sourceWords(row.source), changed: shortDay(row.changed) ? `Changed ${shortDay(row.changed)}` : "",
    status: statusWords(row), act, weight: act && row === next ? "default" : quiet ? "ghost" : "outline",
  };
}

/** Whether a plan ahead of this one has days, so "nothing is planned" would be wrong. */
function followedBy(answer, plan) {
  const after = list(answer.plans).filter((one) => one?.state === PLAN.upcoming && one.id !== plan.id && dayNumber(one.first_day) !== null && !(one.first_day <= plan.last_day));
  return after.sort((a, b) => (a.first_day < b.first_day ? -1 : 1))[0] || null;
}

const nextPlanLine = (plan) => `Your next plan starts on ${weekday(plan.first_day)}, ${shortDay(plan.first_day)}.`;

/** Where next week would be, when the plan runs out before it: `{ line, more, next }`, `next` the plan that follows, or null. */
function endingOf(answer, plan, today) {
  const end = dayNumber(plan.last_day);
  if (plan.state !== PLAN.current || end === null || end >= mondayOf(today) + 2 * WEEK) return null;
  const after = followedBy(answer, plan);
  const line = `The plan ends ${end === today ? "today" : `on ${weekday(plan.last_day)}`}, ${shortDay(plan.last_day)}.`;
  return { line, more: after ? nextPlanLine(after) : "Nothing is planned after it.", next: after?.id || "" };
}

/**
 * The whole screen for one plan: the card, the channels, the rows by week and
 * what the folds say. `channel` narrows the rows to one channel and nothing
 * else: the card counts the plan.
 */
export function planScreen(answer, channel = "") {
  const plan = answer.plan;
  const rows = rowsOf(plan);
  const today = dayNumber(answer.day) ?? dayNumber(localDay());
  const upcoming = plan.state === PLAN.upcoming;
  // A plan that has not started is read from its own first week.
  const monday = mondayOf(upcoming ? dayNumber(plan.first_day) ?? today : today);
  const between = (from, to) => rows.filter((row) => row.at_day !== null && row.at_day >= from && row.at_day < to);
  const week = between(monday, monday + WEEK);
  // Filled only for a week that is on: a plan still ahead has nothing that is next today.
  const next = upcoming ? undefined : week.find((row) => row.state === POST.toWrite && row.number === plan.next_to_write);
  const picked = (some) => (channel ? some.filter((row) => channelsOf(row).includes(channel)) : some);
  // Anything an earlier week still owes her: a post that did not go out, or a draft nobody has said yes to.
  const waiting = upcoming ? [] : picked(between(-Infinity, monday).filter((row) => row.state === POST.notOut || row.state === POST.drafted || row.state === POST.approved));
  const left = waiting.slice(-MAX_LEFT);
  const older = waiting.length - left.length;
  const after = between(monday + WEEK, monday + 2 * WEEK);
  const live = plan.state !== PLAN.ended;
  const name = channelName(channel);
  const counts = countsOf(plan);
  const following = live ? null : followedBy(answer, plan);
  return {
    live, ended: !live, name: planName(plan), period: period(plan),
    lead: leadOf({ plan, rows, today, next, counts }),
    channels: channelBars(plan),
    followed: following && { id: following.id, line: nextPlanLine(following) },
    left: {
      title: left.every((row) => row.at_day >= monday - WEEK) ? "Left from last week" : "Left from earlier weeks",
      rows: live ? left.map((row) => shown(row, { today })) : [],
      older: older && !channel ? `${many(older, "older post", "older posts")} that didn’t go out ${older === 1 ? "is" : "are"} in The whole plan.` : "",
    },
    week: {
      title: upcoming ? "First week" : "This week",
      rows: live ? picked(week).map((row) => shown(row, { today, next })) : [],
      empty: name ? `No ${name} posts ${upcoming ? "that" : "this"} week.` : `Nothing is planned ${upcoming ? "that" : "this"} week.`,
    },
    after: {
      title: upcoming ? "Second week" : "Next week",
      any: live && after.length > 0,
      rows: live ? picked(after).map((row) => shown(row, { today, quiet: true })) : [],
      empty: `No ${name} posts ${upcoming ? "the week after" : "next week"}.`,
      ending: after.length ? null : endingOf(answer, plan, today),
    },
    wholeNote: [many(counts.total, "post", "posts"), period(plan)].filter(Boolean).join(", "),
  };
}

/** The menu's lines, when there is more than one plan. */
export function planMenu(answer) {
  const plans = list(answer?.plans).filter((plan) => plan && typeof plan.id === "string");
  const open = answer?.plan;
  // A plan opened by an older reference may not be in the list: it is still the one on screen.
  const all = open && !plans.some((plan) => plan.id === open.id) ? [open, ...plans] : plans;
  const lines = all.map((plan) => {
    const { total, posted } = countsOf(plan);
    return { id: plan.id, name: planName(plan), state: own(PLAN_WORDS, plan.state), period: period(plan), progress: `${posted} of ${total} posted`, share: percent(posted, total) };
  });
  const more = whole(answer?.plans_total) - lines.length;
  return { open: open?.id || "", lines, more: more > 0 ? `${many(more, "older plan is", "older plans are")} in Content Studio.` : "" };
}

// --- the whole plan ------------------------------------------------------------------------

const chipOf = (row) => {
  const channels = channelsOf(row);
  return { number: row.number, state: row.state, channel: channels[0] || "", topic: text(row.topic), word: own(POST_WORDS, row.state) || POST_WORDS.to_write, title: [named(channels.map(channelName)), kindWord(row.kind), statusWords(row)].filter(Boolean).join(", ") };
};

/**
 * Every week the plan touches, Monday to Sunday, a box a day:
 * `{ boxes, loose, states }`. A box's `chips` are the few it has room to name,
 * its `posts` all of them. A post can go out on a day outside the plan's own
 * dates, so the weeks reach for those too. `loose` are the posts with no
 * date, and any past the most weeks drawn; `states` the marks to explain.
 */
export function wholePlan(answer) {
  const plan = answer.plan;
  const rows = rowsOf(plan);
  const today = dayNumber(answer.day);
  const [first, last] = [dayNumber(plan.first_day), dayNumber(plan.last_day)];
  const days = [first, last, ...rows.map((row) => row.at_day)].filter((day) => day !== null);
  const from = days.length ? mondayOf(Math.min(...days)) : 0;
  const to = days.length ? Math.min(mondayOf(Math.max(...days)) + WEEK, from + MAX_WEEKS * WEEK) : 0;
  const boxes = Array.from({ length: to - from }, (_, i) => {
    const at = from + i;
    const day = dayAt(at);
    const chips = rows.filter((row) => row.at_day === at).map(chipOf);
    return {
      ...dayMark(day, at === today), day, posts: chips, chips: chips.slice(0, MAX_CHIPS), more: chips.length > MAX_CHIPS ? `+${chips.length - MAX_CHIPS} more` : "",
      label: i === 0 || day.endsWith("-01") ? shortDay(day) : String(Number(day.slice(-2))),
      inside: first !== null && last !== null && at >= first && at <= last,
    };
  });
  const states = Object.keys(POST_WORDS).filter((state) => state !== POST.skipped || rows.some((row) => row.state === state));
  return { boxes, loose: rows.filter((row) => row.at_day === null || row.at_day >= to).map(chipOf), states };
}

// --- why this plan ---------------------------------------------------------------------------

const JUDGED_ON = { reach: "How many people each post reaches.", engagement: "Comments, shares and saves, not likes.", intent: "Saves and shares, not likes." };
// Why a channel gets what it gets, where the plan kept no sentence for it.
const STANDING_WORDS = { leads: "your posts do best here", trails: "your posts do less well here", untested: "too early to tell" };

/** The plan's reasoning as rows: `{ note, facts, channels }`, or null for a plan that kept none. */
export function whyOf(plan) {
  const why = plan?.why || {};
  const facts = [
    ["What it is built on", text(why.built_on)],
    ["When your posts did best", text(why.best_times)],
    ["How you’ll know it worked", own(JUDGED_ON, why.judged_on)],
    ["What it tries out", text(why.tries_out)],
  ].filter(([, value]) => value).map(([label, value]) => ({ label, value }));
  const channels = list(why.channels).filter((one) => channelName(one?.channel));
  if (!facts.length && !channels.some((one) => one.leans_on || list(one.tries).length || one.standing)) return null;
  const kept = [text(why.built_on) && "what it is built on", text(why.best_times) && "when your posts did best"].filter(Boolean);
  return {
    note: kept.length ? kept.join(", and ") : "what it leans on, and what it tries out",
    facts,
    channels: channels.map((one) => {
      const made = (kind) => whole(list(one.kinds).find((each) => each?.kind === kind)?.posts);
      const standing = own(STANDING_WORDS, one.standing);
      const bet = (label, { kind, reason } = {}) => (kindWord(kind) ? [{ label, kind, count: `${made(kind) || ""} ${kindWord(kind, made(kind) || 2)}`.trim(), reason: text(reason) }] : []);
      const bets = [...bet("Leans on", one.leans_on || {}), ...list(one.tries).flatMap((each) => bet("Tries", each || {}))];
      const shownBets = bets.length ? bets : list(one.kinds).flatMap((each) => bet("", each || {}));
      // The channel's own standing is said once, where no bet carries a sentence of its own.
      if (standing && shownBets.length && !shownBets.some((each) => each.reason)) shownBets[shownBets.length - 1].reason = standing;
      return { channel: one.channel, name: channelName(one.channel), posts: many(whole(one.posts), "post", "posts"), bets: shownBets };
    }),
  };
}

// --- no plan yet --------------------------------------------------------------------------------

const extra = (count, listed) => (count > listed ? ` and ${count - listed} more` : "");

/** What a first plan is made from, each with whether it is there: `{ note, rows }`. */
export function plansFrom(answer) {
  const { ready, total, voice, topics, accounts } = answer?.plans_from || {};
  const names = list(topics?.names).map(text).filter(Boolean);
  const channels = list(accounts?.channels).map(channelName).filter(Boolean);
  const accountCount = whole(accounts?.count);
  return {
    note: `${whole(ready)} of ${whole(total) || 3} ready`,
    rows: [
      { id: "brand", name: "Your brand", ready: voice?.ready === true, note: voice?.ready === true ? text(voice.text) : "Nothing yet. Add it in Content Studio, under Brand." },
      { id: "topics", name: "Your topics", ready: topics?.ready === true, note: topics?.ready === true ? names.join(", ") + extra(whole(topics.count), names.length) : "None yet. Add them in Content Studio, under Brand." },
      {
        id: "accounts", name: "Your accounts", ready: accounts?.ready === true,
        note: accounts?.ready === true ? [channels.join(", "), accountCount > channels.length && many(accountCount, "account", "accounts")].filter(Boolean).join(", ") : "None yet. Connect one in Content Studio, under Accounts.",
      },
    ],
  };
}

/** A made-up week, said to be one: what a plan looks like before there is one. */
export const EXAMPLE_WEEK = [
  { dow: "Mon", channel: "linkedin", kind: "text", topic: "A story from your own week" },
  { dow: "Wed", channel: "instagram", kind: "slideshow", topic: "One thing your customers get wrong" },
  { dow: "Fri", channel: "tiktok", kind: "video", topic: "What you released, in 30 seconds" },
];

// --- what a button types into Canvas ----------------------------------------------------------------
//
// One hard rule. A request holds the app's own fixed words, a day and a
// channel's name from the table above, and nothing else. Never a plan's name,
// a topic, a source's title, a reason, or a reference: a topic is a model's
// words and a title may be a stranger's, and on Canvas her message is read by
// an agent that holds her private numbers. So each value is checked for its
// shape before it is used, and one that fails gives no request at all.

/** "Wednesday Jan 13", or "" for anything that is not a real day. */
const askDay = (day) => (shortDay(day) ? `${weekday(day)} ${shortDay(day)}` : "");

/** " on LinkedIn": the first channel, which the post was planned for; "" when the plan names none Duct knows. */
function askChannel(row) {
  const [code] = channelsOf(row);
  return code ? ` on ${own(ON_CHANNEL, code) || channelName(code)}` : "";
}

export function draftRequest(row) {
  return askDay(row?.day) && `Draft the post planned for ${askDay(row.day)}${askChannel(row)}.`;
}

export function refitRequest(row) {
  return askDay(row?.day) && `Fit the post that did not go out on ${askDay(row.day)}${askChannel(row)} back into my plan.`;
}

/** The plan she is on needs no name; one that has not started is told apart by its first day. */
export function reviseRequest(plan) {
  if (plan?.state !== PLAN.upcoming) return "Revise my content plan.";
  return shortDay(plan.first_day) ? `Revise my content plan that starts on ${askDay(plan.first_day)}.` : "";
}

export function newPlanRequest(from) {
  return shortDay(from) && `Plan my posts for the two weeks from ${shortDay(from)}.`;
}

// --- refusals and screens ------------------------------------------------------------------------------

/** What the kit's HostError says, as `{ code }`. */
export const refusalOf = (error) => ({ code: text(error?.code) || "failed" });

const SAFE = "Your plan and your posts are safe.";
/** The line under "Your plan didn't load", and whether trying again can help. */
export function failedWords(refusal) {
  if (refusal?.code === CODE.rateLimited) return { line: `${SAFE} Planner was opened a lot of times in a row. Try again in a moment.`, retry: true };
  if (refusal?.code === CODE.signedOut) return { line: `${SAFE} You are signed out of Duct. Sign in, then open Planner again.`, retry: false };
  return { line: `${SAFE} This was on Duct’s side, and trying again usually works.`, retry: true };
}

/** Said above the plan still on screen when the one she picked did not arrive. */
export const KEPT_NOTE = "That plan didn’t load. This is the one you had open.";

const hasPlan = (answer) => answer?.status === STATUS.plan && Boolean(answer.plan) && typeof answer.plan === "object" && Array.isArray(answer.plan.rows);

/**
 * The one screen to draw: `{ view, answer, refusal, notice }`. `kept` is the
 * last plan that arrived: picking another keeps it on screen until the next
 * one lands, and for good when that one does not.
 */
export function screenOf({ loading, result, refusal, kept }) {
  if (refusal?.code === CODE.noHost) return { view: VIEW.cover };
  if (refusal?.code === CODE.turnedOff) return { view: VIEW.turnedOff };
  if (loading) return kept ? { view: VIEW.plan, answer: kept, notice: "" } : { view: VIEW.reading };
  if (hasPlan(result)) return { view: VIEW.plan, answer: result, notice: "" };
  if (result?.status === STATUS.noPlan) return { view: VIEW.noPlan, answer: result };
  if (kept) return { view: VIEW.plan, answer: kept, notice: KEPT_NOTE };
  return { view: VIEW.failed, refusal: refusal || { code: "failed" } };
}
