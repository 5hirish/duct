// The Daily brief's rules, with nothing drawn: which state the app is in,
// which idea is on screen, and the request "Draft this" types into Canvas.
//
// Kept apart from the components so each rule is one plain function: the
// app's unit tests call them with the answers Duct can give (ideas, a quiet
// day, nothing connected, every refusal) and check the state that follows.
//
// What Duct answers for a day is its own contract (the tool named post_ideas):
//   { status, day, window: { from, to }, ideas: [...], sources: [...] }
// and a refusal carries a code. Every field is read defensively here, because
// a cached answer written by an older Duct is still an answer.

/** What a day's answer says it found. */
export const STATUS = { ideas: "ideas", quiet: "quiet", empty: "empty" };

/** The refusal codes that get a state of their own; any other is "failed". */
export const CODE = {
  noHost: "no_host",
  noKey: "no_key",
  turnedOff: "turned_off",
  rateLimited: "rate_limited",
  timeout: "timeout",
  signedOut: "signed_out",
};

/** Every screen the app has. One is on at a time (`viewOf`). */
export const VIEW = {
  loading: "loading",
  idea: "idea",
  done: "done",
  quiet: "quiet",
  empty: "empty",
  noKey: "no_key",
  turnedOff: "turned_off",
  failed: "failed",
  cover: "cover",
};

/** How one source fared, as Duct reports it. */
export const SOURCE = { read: "read", quiet: "quiet", notConnected: "not_connected", failed: "failed" };

/** A day holds at most three ideas, an idea at most three facts. */
export const MAX_IDEAS = 3;
export const MAX_FACTS = 3;
/** Rows in "What Duct read": every source it has today, with room to spare. */
export const MAX_SOURCES = 8;
/** The most a request typed into Canvas may hold; the host refuses a longer one. */
export const ASK_MAX_CHARS = 2000;
/** Where a draft is written for first. */
export const CHANNEL = "LinkedIn";

const text = (value) => (typeof value === "string" ? value.trim() : "");
const two = (n) => String(n).padStart(2, "0");

/** The reader's own date, as YYYY-MM-DD: their morning, not the server's. */
export function localDay(now = new Date()) {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * Where "Not this one" is kept. The day is in the key, so yesterday's
 * answers are never read today and the count starts again each morning.
 */
export const passedKey = (day) => `passed:${day}`;

/** The ideas of an answer, cleaned: an idea needs an id and its sentence, a fact its words. */
export function ideasOf(brief) {
  const listed = Array.isArray(brief?.ideas) ? brief.ideas : [];
  return listed
    .filter((idea) => idea && text(idea.id) && text(idea.idea))
    .slice(0, MAX_IDEAS)
    .map((idea) => ({
      id: text(idea.id),
      idea: text(idea.idea),
      audience: text(idea.audience),
      post_line: text(idea.post_line),
      check_first: text(idea.check_first),
      facts: (Array.isArray(idea.facts) ? idea.facts : [])
        .filter((fact) => fact && text(fact.text))
        .slice(0, MAX_FACTS)
        .map((fact) => ({ text: text(fact.text), source: text(fact.source) })),
    }));
}

/** The sources of an answer, cleaned, for "What Duct read". */
export function sourcesOf(brief) {
  const listed = Array.isArray(brief?.sources) ? brief.sources : [];
  return listed
    .filter((source) => source && text(source.label))
    .slice(0, MAX_SOURCES)
    .map((source) => ({ label: text(source.label), status: text(source.status), note: text(source.note) }));
}

/** The ids passed on today, whatever the store handed back. */
export function passedOf(stored) {
  return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
}

/**
 * The one screen to draw: `{ view, idea, index, total }`.
 *
 * A refusal wins over everything, then waiting. An answer with ideas shows
 * the first one not passed on, or the end when all were; `index` is that
 * idea's place among today's, counted from one. An answer that claims ideas
 * and holds none that can be drawn is a quiet day, never a blank screen.
 */
export function viewOf({ loading, refusal, brief, passed }) {
  if (refusal) {
    const view = refusal.code === CODE.noHost ? VIEW.cover : refusal.code === CODE.noKey ? VIEW.noKey : refusal.code === CODE.turnedOff ? VIEW.turnedOff : VIEW.failed;
    return { view, idea: null, index: 0, total: 0 };
  }
  if (loading || !brief) return { view: VIEW.loading, idea: null, index: 0, total: 0 };
  const ideas = ideasOf(brief);
  if (brief.status === STATUS.empty) return { view: VIEW.empty, idea: null, index: 0, total: 0 };
  if (brief.status !== STATUS.ideas || !ideas.length) return { view: VIEW.quiet, idea: null, index: 0, total: 0 };
  const gone = new Set(passedOf(passed));
  const at = ideas.findIndex((idea) => !gone.has(idea.id));
  if (at < 0) return { view: VIEW.done, idea: null, index: 0, total: ideas.length };
  return { view: VIEW.idea, idea: ideas[at], index: at + 1, total: ideas.length };
}

/**
 * What "Draft this" types into Canvas, as the person would have typed it:
 * the idea, who it is for, the facts with where each came from, the line to
 * start from and the channel. Nothing is sent; they read it and press send.
 * Facts are dropped from the end before the request is ever cut mid-word.
 */
export function draftRequest(idea) {
  const facts = (idea.facts || []).map((fact) => `- ${fact.text}${fact.source ? ` (${fact.source})` : ""}`);
  const lines = (...parts) => parts.filter(Boolean).join("\n");
  // Paragraphs, with an empty one left out: an idea may come with no line or nothing to check.
  const write = (kept) => [
    `Draft a ${CHANNEL} post for me from this idea.`,
    lines(`The idea: ${idea.idea}`, idea.audience && `Who it's for: ${idea.audience}`),
    kept.length ? lines("What it's based on:", ...kept) : "",
    lines(idea.post_line && `A line to start from: ${idea.post_line}`, idea.check_first && `Check first: ${idea.check_first}`),
    "Use only these facts, keep it in my voice, and show me the draft before anything is posted.",
  ].filter(Boolean).join("\n\n");
  let kept = facts;
  let request = write(kept);
  while (request.length > ASK_MAX_CHARS && kept.length) {
    kept = kept.slice(0, -1);
    request = write(kept);
  }
  return request.slice(0, ASK_MAX_CHARS);
}

/**
 * A window's two days as the reader's language writes a span of dates
 * ("Dec 18 – 24"), or "" when it has none. The browser joins them: which
 * comes first, the day or the month, is not this app's to decide.
 */
export function windowWords(span, locale) {
  const day = (iso) => {
    const at = /^\d{4}-\d{2}-\d{2}$/.test(text(iso)) ? new Date(`${iso}T00:00:00Z`) : null;
    return at && !Number.isNaN(at.getTime()) ? at : null;
  };
  const from = day(span?.from);
  const to = day(span?.to);
  if (!from || !to) return "";
  const options = { day: "numeric", month: "short", timeZone: "UTC" };
  let words;
  try {
    words = new Intl.DateTimeFormat(locale || "en", options);
  } catch {
    // A locale this browser does not know: English says it well enough.
    words = new Intl.DateTimeFormat("en", options);
  }
  if (from.getTime() === to.getTime()) return words.format(to);
  return typeof words.formatRange === "function" ? words.formatRange(from, to) : `${words.format(from)} to ${words.format(to)}`;
}

/** The headline once every idea was passed on, by how many there were. */
export function doneTitle(total) {
  return total >= MAX_IDEAS ? "That's all three for today" : total === 2 ? "That's both for today" : "That's the one for today";
}

// A reason longer than this is not a line any more; the app's own words go in its place.
const MAX_REASON_CHARS = 140;

/**
 * Why today's idea did not arrive, in one line. The codes the app knows get
 * its own words; anything else is Duct's sentence when it is short enough to
 * be one, and a plain line when it is not.
 */
export function failureLine(refusal) {
  const code = refusal?.code;
  if (code === CODE.timeout) return "Writing it up took too long. Your week is still there, so trying again usually works.";
  if (code === CODE.rateLimited) return "That was a lot of tries in a row. Give it a minute, then try again.";
  if (code === CODE.signedOut) return "You've been signed out. Sign in again and today's idea will be here.";
  const said = text(refusal?.message);
  return said && said.length <= MAX_REASON_CHARS ? said : "Something went wrong on Duct's side, not yours. Nothing was posted.";
}

/** One source's line in "What Duct read": its note when it was read, a plain word when it was not. */
export function sourceLine(source) {
  if (source.status === SOURCE.notConnected) return "Not connected";
  // The server says why when it knows (a sign-in that expired, and where to renew it).
  if (source.status === SOURCE.failed) return source.note || "Couldn't be read today";
  if (source.status === SOURCE.quiet) return source.note || "Nothing new this week";
  return source.note || "Read";
}
