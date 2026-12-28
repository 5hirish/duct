// Post studio's rules and words, with nothing drawn: which screen it is on,
// which post leads, what each list shows, when a post was written, goes out or
// went out, what is said after a press, and the two requests a button types
// into Canvas.
//
// Kept apart from the components so each rule is one plain function: the
// app's unit tests call them with the answers Duct can give and check what
// follows.
//
// What Duct answers is its own contract (the tool named read_posts):
//   { status: "posts" | "no_posts", today, channel, counts, channels,
//     waiting, not_out, going_out, went_out }
// and a refusal carries a code. `today` is the day as Duct used it, and every
// "Wednesday" here is counted from that one. `counts` are of every post there
// is; a list shorter than its count was cut. Every field is read defensively.
//
// The words are the approved design's. Each line says who did it, so nothing
// reads as posted without her, and nobody is blamed for a post that did not
// go out.

/** What an answer says there is. */
export const STATUS = { posts: "posts", none: "no_posts" };

/** The refusal codes the app words itself; any other is Duct's fault, said plainly. */
export const CODE = {
  noHost: "no_host", turnedOff: "turned_off", rateLimited: "rate_limited", signedOut: "signed_out", timeout: "timeout", needsClick: "needs_click", busy: "busy",
  needsConsent: "needs_consent", notFound: "not_found", notWaiting: "not_waiting", notScheduled: "not_scheduled", alreadyOut: "already_out", notConnected: "not_connected", schedulerFailed: "scheduler_failed",
};

/** Every screen the app has. One is on at a time (`screenOf`). */
export const VIEW = { cover: "cover", reading: "reading", posts: "posts", none: "none", turnedOff: "turned_off", failed: "failed" };

/** The pages of Duct the app may ask its host to open. */
export const OPEN = { post: "post", toChange: "post_to_change", planner: "planner" };

/** How Duct's publish dialog closed. */
export const OUTCOME = { scheduled: "scheduled", posted: "posted", nothing: "nothing" };

/** What a press was for, which decides what a refusal of it means. */
export const ACT = { skip: "skip", take: "take", publish: "publish", canvas: "canvas", page: "page", planner: "planner" };

/** How many posts "Went out" asks for: the last three, or as many as Duct will list. */
export const WENT = { latest: "latest", all: "all" };

/** The channels a post can be on, by Duct's code: the only names a request may hold. */
export const CHANNELS = {
  linkedin: "LinkedIn", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", twitter: "X", facebook: "Facebook",
  threads: "Threads", bluesky: "Bluesky", pinterest: "Pinterest", google_business: "Google Business", blog: "Blog", wordpress: "WordPress",
};

/** Why a draft is skipped: Duct's code, and what she reads. */
export const REASONS = [
  { code: "not_true", name: "Not true" }, { code: "too_revealing", name: "Gives too much away" }, { code: "not_interesting", name: "Not interesting" },
  { code: "already_said", name: "Already said" }, { code: "wrong_voice", name: "Not my voice" },
];

/** Said under a button that types a request. */
export const ASK_NOTE = "It types the request into Canvas. You decide whether to send it.";

/** Rows each list opens on; the rest are behind "See all". */
export const CUT = { also: 4, going: 4, went: 3 };

// Past either, the words fold: a LinkedIn post runs to 3,000 characters.
const FOLD_CHARS = 320;
const FOLD_LINES = 6;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WEEK = 7;
const DAY_MS = 86400000;

const text = (value) => (typeof value === "string" ? value.trim() : "");
const list = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);
const whole = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
const many = (n, one, other) => `${n} ${n === 1 ? one : other}`;
const own = (table, key) => (typeof key === "string" && Object.hasOwn(table, key) ? table[key] : "");
const capital = (words) => words.charAt(0).toUpperCase() + words.slice(1);

// --- days and hours ---------------------------------------------------------------------
// A day is "YYYY-MM-DD" and nothing else, counted in days since 1970 where it is compared.

const DAY = /^\d{4}-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** A day as a number, or null for anything that is not a real one. */
function dayNumber(value) {
  if (typeof value !== "string" || !DAY.test(value)) return null;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(value) ? at / DAY_MS : null;
}
/** "Friday". 1 January 1970 was a Thursday, the fourth day of a week that starts on Monday. */
export function weekday(value) {
  const number = dayNumber(value);
  return number === null ? "" : WEEKDAYS[(number + 3) % WEEK];
}

/** The reader's own day, which Duct works out "today" from. */
export function localDay(now = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** The reader's time zone, which decides every day and hour Duct answers with, the suggested one included. */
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
/** "Sun, Jan 10". */
export const dayLine = (value) => (shortDay(value) ? `${weekday(value).slice(0, 3)}, ${shortDay(value)}` : "");
/** "9:00 AM" from "09:00". */
export function clock(value) {
  const [, hours, minutes] = text(value).match(TIME) || [];
  if (!hours) return "";
  const hour = Number(hours);
  return `${hour % 12 || 12}:${minutes} ${hour < 12 ? "AM" : "PM"}`;
}
/** "Wed, Jan 13, 9:00 AM", or "" when either half is not there. */
export const whenLine = (at) => (dayLine(at?.day) && clock(at?.time) ? `${dayLine(at.day)}, ${clock(at.time)}` : "");

/** A day of her plan said as she would: "today", "Wednesday", "next Monday", else its date. */
export function planDay(day, today) {
  const [at, now] = [dayNumber(day), dayNumber(today)];
  if (at === null) return "";
  if (now === null || at < now || at - now > WEEK) return shortDay(day);
  if (at === now) return "today";
  return at - now === WEEK ? `next ${weekday(day)}` : weekday(day);
}

/** "Written Thursday, for Wednesday’s slot in your plan". */
export function writtenLine(post, today) {
  const [at, now] = [dayNumber(post?.written), dayNumber(today)];
  if (at === null) return "";
  const ago = now === null ? -1 : now - at;
  const when = ago === 0 ? "today" : ago > 0 && ago < WEEK ? weekday(post.written) : ago === WEEK ? `last ${weekday(post.written)}` : shortDay(post.written);
  const slot = planDay(post.plan_day, today);
  if (!slot) return `Written ${when}`;
  return `Written ${when}, for ${/\d$/.test(slot) ? `the ${slot}` : `${slot}’s`} slot in your plan`;
}

// --- names ------------------------------------------------------------------------------

export const channelName = (code) => own(CHANNELS, code);
const channelsOf = (post) => list(post?.channels).filter((code) => channelName(code));

/** "Instagram", or "Instagram and 4 more". */
export function whereLine(post) {
  const [first, ...rest] = channelsOf(post);
  if (!first) return "";
  return rest.length ? `${channelName(first)} and ${rest.length} more` : channelName(first);
}

/** "0:24" from seconds, or "". */
export function lengthOf(video) {
  const seconds = whole(video?.seconds);
  return seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "";
}

const KIND = { slideshow: "Carousel", video: "Short video", image: "Picture", text: "Text post" };

/** "Carousel, 6 slides", "Short video, 0:24", "Text post": what she is about to approve, the replies that go with it included. */
export function kindLine(post) {
  const name = own(KIND, post?.kind) || "Post";
  const slides = whole(post?.slides_total);
  const size = post?.kind === "slideshow" && slides ? many(slides, "slide", "slides") : post?.kind === "video" ? lengthOf(post.video) : "";
  const replies = whole(post?.replies);
  return `${size ? `${name}, ${size}` : name}${replies ? ` and ${many(replies, "reply", "replies")}` : ""}`;
}

const titleOf = (post) => text(post?.title) || text(post?.words).split("\n")[0] || own(KIND, post?.kind) || "Post";

/** 18412 is "18.4K". A count that rounds up to a million says so. */
export function compact(value) {
  const n = whole(value);
  if (n >= 999500) return `${Math.round(n / 1e5) / 10}M`;
  if (n >= 99950) return `${Math.round(n / 1e3)}K`;
  if (n >= 1000) return `${Math.round(n / 100) / 10}K`;
  return String(n);
}

// --- requests -----------------------------------------------------------------------------
// The app's own words and a channel's name from the table above. Never a word
// of a post: a title or a scheduler's sentence may be anybody's.

/** "Draft a new LinkedIn post.", or "" for a channel that is not one. */
export function newPostRequest(channel) {
  const name = channelName(channel);
  return name ? `Draft a new ${channel === "blog" ? "blog" : name} post.` : "";
}
export const FIRST_POST_REQUEST = "Draft my first post.";

// --- the lead -----------------------------------------------------------------------------

/** Why the time beside a draft is that one. */
export function whyLine(suggested, channel) {
  const name = channelName(channel);
  const posts = whole(suggested?.posts);
  if (suggested?.reason === "history" && posts) return `Your ${name ? `${name} ` : ""}posts did best at this hour, from ${many(posts, "post", "posts")}.`;
  return `A good default${name ? ` for ${name}` : ""} until five posts have numbers.`;
}

/** What the Skip menu says before a reason is picked. */
export function skipLine(post, today) {
  const day = planDay(post?.plan_day, today);
  return `It leaves this list${day ? ` and ${day} is marked skipped in your plan` : ""}. Tell Duct why, and the next one is better.`;
}

/** Said under the buttons: what pressing the filled one leads to. */
export function nextLine(post) {
  const scheduler = text(post?.scheduler);
  return `Next you pick the accounts and the time.${scheduler ? ` It goes out through ${scheduler}, the scheduler you connected.` : ""}`;
}

const leadOf = (post, refused, today) => {
  const words = text(post.words);
  const [channel] = channelsOf(post);
  return {
    post: post.post, refused, channel, title: titleOf(post), where: whereLine(post), kind: kindLine(post), kindCode: post.kind,
    words, folds: words.length > FOLD_CHARS || words.split("\n").length > FOLD_LINES,
    // Nobody should approve what they were not shown, so a cut post says so.
    cut: post.words_cut ? "The rest of these words isn’t shown here. Change it opens all of them." : "",
    tags: list(post.hashtags).map(text).filter(Boolean).join(" "),
    slides: list(post.slides), slidesTotal: Math.max(whole(post.slides_total), list(post.slides).length),
    video: post.kind === "video" ? post.video || null : null, length: lengthOf(post.video), picture: post.picture || null,
    written: writtenLine(post, today), when: whenLine(post.suggested), why: whenLine(post.suggested) ? whyLine(post.suggested, channel) : "",
    was: refused ? whenLine(post) : "", said: refused ? text(post.scheduler_said) : "",
    skip: skipLine(post, today), next: nextLine(post),
  };
};

// --- the lists --------------------------------------------------------------------------------

const rowOf = (post) => ({ post: post.post, title: titleOf(post), marks: channelsOf(post), where: whereLine(post), kind: post.kind, picture: post.picture || null });

/** What is known about a post whose time passed with no word back (Duct's `awaiting_why`). */
const AWAITING = {
  still_queued: "Your scheduler has not sent it yet.",
  timeout: "Your scheduler did not answer. Duct asks it again when you open this.", unreachable: "Your scheduler did not answer. Duct asks it again when you open this.", busy: "Your scheduler did not answer. Duct asks it again when you open this.",
  key: "Paste a fresh key in Toolbox.", not_connected: "Connect your scheduler again in Toolbox.", refused: "Your scheduler would not say.", not_booked: "No scheduler holds this one.",
};

/** A post going out: the channel and the time, never an account, because which ones it was booked for is not kept. */
const goingRow = (post, just) => ({
  ...rowOf(post), at: post.awaiting_result ? "Should be out by now" : whenLine(post) || "No time set", late: Boolean(post.awaiting_result),
  sub: [whereLine(post), post.post === just && !post.awaiting_result ? "scheduled just now" : ""].filter(Boolean).join(" · "),
  why: post.awaiting_result ? own(AWAITING, post.awaiting_why) : "",
});
const refusedRow = (post) => ({ ...rowOf(post), refused: `Didn’t go out. ${text(post.scheduler_said) ? `Your scheduler said: ${text(post.scheduler_said)}` : "Your scheduler gave no reason."}` });

const NUMBERS = ["views", "likes", "comments", "shares"];
/** A number the channel does not report is left out: it is not zero. */
const wentRow = (post) => ({
  ...rowOf(post), sub: dayLine(post.day),
  numbers: NUMBERS.filter((name) => Number.isFinite(post.numbers?.[name])).map((name) => ({ name, value: compact(post.numbers[name]) })),
});

const countsOf = (counts) => ({ waiting: whole(counts?.waiting), going_out: whole(counts?.going_out), not_out: whole(counts?.not_out), posted: whole(counts?.posted) });

/** The top line, a part at a time; the first is the strong one when something needs her. */
export function topLine(answer) {
  const { waiting, going_out, not_out, posted } = countsOf(answer?.counts);
  const parts = [
    not_out && `${not_out} didn’t go out`, waiting && many(waiting, "draft waiting", "drafts waiting"),
    going_out && `${going_out} approved and going out`, posted && `${posted} posted`,
  ].filter(Boolean);
  return { parts: parts.length ? parts : ["Nothing here yet"], strong: not_out + waiting > 0 };
}

/** The chips, most posts first as Duct orders them; one channel has nothing to choose between. */
export const chipsOf = (answer) => list(answer?.channels).map((one) => one.channel).filter((code) => channelName(code));

/** Whether every list holds every post its count speaks of, so a channel can be picked with no asking. */
export function isWhole(answer) {
  const counts = countsOf(answer?.counts);
  return list(answer?.waiting).length >= counts.waiting && list(answer?.not_out).length >= counts.not_out && list(answer?.going_out).length >= counts.going_out && list(answer?.went_out).length >= counts.posted;
}

/** The same answer on one channel: what is on screen the moment a chip is pressed. */
export function narrow(answer, channel) {
  if (!channel) return answer;
  const on = (rows) => list(rows).filter((post) => list(post.channels).includes(channel));
  const counts = list(answer.channels).find((one) => one.channel === channel);
  return { ...answer, channel, counts: countsOf(counts), waiting: on(answer.waiting), not_out: on(answer.not_out), going_out: on(answer.going_out), went_out: on(answer.went_out) };
}

const LISTS = [["waiting", "waiting"], ["not_out", "not_out"], ["going_out", "going_out"], ["went_out", "posted"]];
/** The answer without one post, which has just been answered: its row goes and its count is one less. */
export function without(answer, post) {
  const next = { ...answer, counts: countsOf(answer.counts) };
  for (const [key, count] of LISTS) {
    const kept = list(answer[key]).filter((one) => one.post !== post);
    next.counts[count] -= list(answer[key]).length - kept.length;
    next[key] = kept;
  }
  return next;
}

const listOf = (rows, total) => ({ rows, total: Math.max(total, rows.length), more: Math.max(0, total - rows.length) });

/**
 * Everything the posts' screen draws. `lead` is the post she picked to read,
 * if it still waits; else one that did not go out leads, then the draft that
 * has waited longest. `just` is the post she scheduled a moment ago.
 */
export function postsScreen(answer, { lead = "", just = "" } = {}) {
  const { today } = answer;
  const counts = countsOf(answer.counts);
  const [refused, drafts, going] = [list(answer.not_out), list(answer.waiting), list(answer.going_out)];
  const queue = [...refused, ...drafts];
  const top = queue.find((post) => post.post === lead) || queue[0] || null;
  const others = refused.filter((post) => post !== top).map(refusedRow);
  // The one she has just scheduled is first, so the line above can send her to it.
  const inOrder = [...going.filter((post) => post.post === just), ...going.filter((post) => post.post !== just)];
  const leads = refused.includes(top);
  const channel = channelName(answer.channel);
  return {
    top: topLine(answer), channel: answer.channel || "", chips: chipsOf(answer),
    lead: top && leadOf(top, leads, today),
    clear: channel ? `Nothing is waiting on ${channel}` : "Nothing is waiting on you",
    also: listOf(drafts.filter((post) => post !== top).map((post) => ({ ...rowOf(post), first: text(post.words).split("\n")[0] || titleOf(post), sub: whenLine(post.suggested) })), counts.waiting - (top && !leads ? 1 : 0)),
    going: listOf([...others, ...inOrder.map((post) => goingRow(post, just))], counts.not_out + counts.going_out - (leads ? 1 : 0)),
    went: listOf(list(answer.went_out).map(wentRow), counts.posted),
  };
}

// --- what is said after a press ------------------------------------------------------------------

/** After a skip. The day is said only when the draft was in her plan. */
export function skippedLine(answer, today) {
  const reason = REASONS.find((one) => one.code === answer?.reason)?.name || "";
  const day = planDay(answer?.plan_day, today);
  return `Skipped${reason ? ` as “${reason}”` : ""}.${day ? ` ${capital(day)} is marked skipped in your plan.` : ""}`;
}
export const takenLine = (title) => `“${title}” is a draft again. Nothing was deleted.`;
/** After the publish dialog closed: the hour is the one Duct now holds, read again, never one the app worked out. */
export function publishedLine(outcome, answer, post) {
  if (outcome === OUTCOME.posted) return "Posted. You’ll find it under Went out.";
  const row = list(answer?.going_out).find((one) => one.post === post);
  const [where, when] = [whereLine(row), whenLine(row)];
  return `Scheduled${where && when ? ` for ${where}, ${when}` : ""}. You can take it back under Going out.`;
}

const OFF = { [ACT.skip]: "Skipping a draft", [ACT.take]: "Taking a post back" };
const CLOSED = {
  [ACT.publish]: "The publish dialog didn’t open. Try again in a moment.",
  [ACT.canvas]: "Canvas didn’t open. Open Canvas from the menu on the left and ask Duct for this there.",
  [ACT.page]: "That page didn’t open. You’ll find it in Content Studio, in the menu on the left.",
  [ACT.planner]: "Planner didn’t open. You’ll find it under Apps, in the menu on the left.",
  [ACT.skip]: "That didn’t go through. Try again in a moment.", [ACT.take]: "That didn’t go through. Try again in a moment.",
};

/**
 * What a refused press says, and whether the posts are read again because they
 * are not what the screen shows: `{ line, again }`. Nothing is said of a press
 * that opened nothing because a dialog is up, or because nobody pressed.
 */
export function refusedPress(act, refusal) {
  const { code, why } = refusal || {};
  if (code === CODE.needsClick || code === CODE.busy) return { line: act === ACT.publish || own(OFF, act) ? "" : CLOSED[act], again: false };
  if (code === CODE.rateLimited) return { line: "Try again in a moment.", again: false };
  if (act === ACT.canvas || act === ACT.page || act === ACT.planner) return { line: CLOSED[act], again: false };
  // She said no when the page asked, or switched it off since. Either way it is off, and only she can turn it on.
  if (own(OFF, act) && (code === CODE.needsConsent || code === CODE.turnedOff)) return { line: `${OFF[act]} is switched off for this app. Open Access, above this app, to switch it on.`, again: false };
  if (code === CODE.notWaiting) return { line: "That draft was already answered.", again: true };
  if (code === CODE.alreadyOut) return { line: "It already went out, so it can’t be taken back.", again: true };
  if (code === CODE.notConnected) return { line: "Still scheduled. Connect your scheduler again in Toolbox to cancel it.", again: false };
  if (code === CODE.schedulerFailed) return { line: `Still scheduled. ${why === "key" ? "Paste a fresh key in Toolbox, then try again." : "Try again in a moment."}`, again: false };
  // Nobody knows yet whether it was done, so the posts say.
  if (code === CODE.notScheduled || code === CODE.notFound || code === CODE.timeout) return { line: "", again: true };
  return { line: CLOSED[act] || "", again: false };
}

// --- refusals and which screen is on ----------------------------------------------------------------

/** The refusal in a thrown HostError: its code, and what else the answer held. */
export function refusalOf(error) {
  return { ...(error?.data && typeof error.data === "object" ? error.data : {}), code: error?.code || "failed" };
}

const SAFE = "Nothing is lost, and what is scheduled still goes out.";
/** A reading that did not finish: whose side it was on, what is safe, and whether asking again can help. */
export function failedWords(refusal) {
  if (refusal?.code === CODE.rateLimited) return { line: `Post studio asked a lot of times in a row. ${SAFE} Try again in a moment.`, retry: true };
  if (refusal?.code === CODE.signedOut) return { line: `You are signed out of Duct. ${SAFE} Sign in, then open Post studio again.`, retry: false };
  return { line: `This was on Duct’s side. ${SAFE}`, retry: true };
}

/** Said above the posts still on screen when a later reading did not arrive. */
export const KEPT_NOTE = "Your posts couldn’t be read just now. These are from a moment ago.";

/**
 * The one screen to draw: `{ view, answer, refusal, notice }`. `shown` is the
 * best answer there is for what she picked, which stays on screen while the
 * next one is on its way, and for good when that one does not arrive.
 */
export function screenOf({ loading, refusal, shown }) {
  if (refusal?.code === CODE.noHost) return { view: VIEW.cover };
  if (refusal?.code === CODE.turnedOff) return { view: VIEW.turnedOff };
  if (shown?.status === STATUS.none) return { view: VIEW.none, answer: shown };
  if (shown?.status === STATUS.posts) return { view: VIEW.posts, answer: shown, notice: refusal ? KEPT_NOTE : "" };
  if (loading) return { view: VIEW.reading };
  return { view: VIEW.failed, refusal: refusal || { code: "failed" } };
}
