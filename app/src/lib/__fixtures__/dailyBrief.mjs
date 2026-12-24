// What the Daily brief (#910) can be answered, for /preview and the tests:
// every answer Duct gives the app's one question (the tool `post_ideas`), in
// the shape the backend returns it, and each refusal it can meet.
//
// The business is Solo, the fictional budgeting app for freelancers of
// solo-story.mjs; nothing here is real. The week is the one the app's sources
// could really show: what merged on GitHub, what Duct recorded (a report, a
// change approved), what went up on the blog, a milestone reached. No figure
// comes from a source the brief does not read, and every label, note and
// source line is worded as the backend writes it (agents/content/post_ideas.py):
// a preview that says more than the server can is a promise nobody keeps.
//
// `long` is what a layout has to survive and a sample never shows: German, a
// single fact, and one word of 60 characters with no place to break.
//
// No JSON import: Node reads this file as plainly as the app's bundler does.

const DAY = "2026-12-24";
const WINDOW = { from: "2026-12-18", to: "2026-12-24" };

const SOURCES_READ = [
  { label: "GitHub", status: "read", note: "14 merged pull requests." },
  { label: "Duct reports and changes", status: "read", note: "2 briefs and reports, 1 change Duct made." },
  { label: "Your blog", status: "read", note: "1 published post." },
];

const IDEAS = [
  {
    id: "5f0a91c2",
    audience: "Freelancers who chase late payments",
    idea: "Show the reminder that goes out by itself when an invoice is a week late.",
    facts: [
      { text: "Automatic late-payment reminders went live on Tuesday.", source: "GitHub · merged 22 Dec", kind: "pull_request", at: "2026-12-22", url: "https://github.com/solo-app/solo/pull/482" },
      { text: "Your guide to chasing a late invoice is the page most people found you by this week.", source: "Duct report · 21 Dec", kind: "artifact", at: "2026-12-21", url: "" },
      { text: "You published “What to say when a client pays late” on Friday.", source: "Your blog · published 18 Dec", kind: "post", at: "2026-12-18", url: "https://solo.example/blog/client-pays-late" },
    ],
    post_line: "Client paying late again? From this week, Solo sends the awkward reminder so you don't have to.",
    check_first: "Reminders are on for new invoices only. Say so, or switch them on for old ones first.",
  },
  {
    id: "b7d2e640",
    audience: "Founders who run their own ads",
    idea: "Tell the story of the ad you paused on Monday, and the number that made you do it.",
    facts: [
      { text: "The Freelancers campaign was paused on Monday.", source: "Duct change · applied 21 Dec", kind: "change_set", at: "2026-12-21", url: "" },
      { text: "A signup from it cost more than twice your target.", source: "Duct report · 20 Dec", kind: "artifact", at: "2026-12-20", url: "" },
    ],
    post_line: "I switched off my best-looking ad this week. Here is the number that made me do it.",
    check_first: "",
  },
  {
    id: "c31e08aa",
    audience: "Freelancers on a monthly retainer",
    idea: "Say who recurring invoices are for.",
    facts: [
      { text: "Recurring invoices shipped in release 2.4.", source: "GitHub · released 19 Dec", kind: "release", at: "2026-12-19", url: "https://github.com/solo-app/solo/releases/tag/v2.4" },
    ],
    post_line: "Same client, same amount, every month? You can stop sending that invoice by hand.",
    check_first: "",
  },
];

const answer = (status, extra = {}) => ({ status, day: DAY, window: WINDOW, ideas: [], sources: SOURCES_READ, ...extra });

/** Every answer `post_ideas` gives, by the state it puts the app in. */
export const DAILY_BRIEF = {
  ideas: answer("ideas", { ideas: IDEAS }),
  one: answer("ideas", { ideas: IDEAS.slice(0, 1) }),
  long: answer("ideas", {
    ideas: [{
      id: "9e44d1f7",
      audience: "Freiberuflerinnen und Freiberufler, die verspäteten Zahlungen hinterherlaufen",
      idea: "Schreib über deinen Leitfaden zu verspäteten Rechnungen und Zahlungserinnerungen, und über die Rechnungsstellungsautomatisierungsverbesserungsmaßnahmenübersicht.",
      facts: [
        { text: "Zahlungserinnerungsautomatisierungsfunktionalitätserweiterungen sind seit Dienstag für alle Kundinnen und Kunden live.", source: "GitHub · zusammengeführt am 22. Dez. · solo-app/solo/pull/482/rechnungserinnerungen", kind: "pull_request", at: "2026-12-22", url: "" },
      ],
      post_line: "Zahlt dein Kunde schon wieder zu spät? https://solo.example/blog/was-du-sagst-wenn-ein-kunde-zu-spaet-zahlt-und-nicht-antwortet",
      check_first: "Erinnerungen gelten nur für neue Rechnungen. Sag das dazu, oder schalte sie vorher auch für alte ein.",
    }],
  }),
  quiet: answer("quiet", {
    sources: [
      { label: "GitHub", status: "read", note: "2 merged pull requests." },
      { label: "Duct reports and changes", status: "quiet", note: "Nothing new this week." },
      { label: "Your blog", status: "quiet", note: "Nothing new this week." },
    ],
  }),
  empty: answer("empty", {
    sources: [
      { label: "GitHub", status: "not_connected", note: "Not connected." },
      { label: "Duct reports and changes", status: "quiet", note: "Nothing new this week." },
      { label: "Your blog", status: "not_connected", note: "Not connected." },
    ],
  }),
};

/** The refusals the app has a state for: `{ code, error }` as a `CallToolResult` carries them. */
export const DAILY_BRIEF_REFUSALS = {
  noKey: { code: "no_key", error: "Add a model key to write today's ideas." },
  turnedOff: { code: "turned_off", error: "You turned this off for the app." },
  failed: { code: "failed", error: "Your AI provider turned the request down." },
  timeout: { code: "timeout", error: "Duct did not answer in time." },
};
