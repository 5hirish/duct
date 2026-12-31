/**
 * Your AI: what a person has, and what Duct can do with it.
 *
 * The page this serves used to answer in tiers and model names, which is the
 * right vocabulary for choosing a model and the wrong one for the question
 * most people arrive with: "I signed in with ChatGPT, why can't it make a
 * picture?" So the first view is two lists. What you have: a plan, a key, a
 * server, each with what it costs. What Duct can do: five jobs, each set up
 * and saying where it runs, or not, with the one step that sets it up.
 *
 * Nothing here decides what runs. Every answer is the server's
 * (`/providers/status`, `/models/preview`), computed by the code the run
 * itself uses; this module only arranges those answers into rows, so the page
 * cannot promise a job the run would refuse. It is pure on purpose: the rows
 * are tested here, without a browser.
 *
 * A capability grid (providers down, jobs across) would say the same thing
 * and was drawn twice. It makes the reader do the join. A job row does the
 * join for them and shows only its answer.
 */
import { msg } from "@lingui/core/macro";
import { planLabel } from "./chatgpt.js";
import { PLACE_MAC, PLACE_ONLINE, placeFor } from "./localModels.js";

/** The page's three tabs, and the names older links used for the first two. */
export const TABS = ["where", "accounts", "usage"];
const TAB_ALIASES = { tiers: "where", providers: "accounts" };

/** The tab a `?tab=` value means. An unknown one is a typo or a stale link, not a fourth view. */
export function tabFor(requested) {
  const tab = TAB_ALIASES[requested] || requested;
  return TABS.includes(tab) ? tab : TABS[0];
}

/**
 * The five jobs, in the order a newcomer meets them. `sub` is what the job is
 * for, in her words: the row says that, never a model's name. `opens` marks
 * the ones with something to choose (a model); the other two are answers only.
 */
export const JOBS = [
  { id: "thinking", label: msg`Thinking and writing`, sub: msg`Briefs, audits, answers and drafts`, opens: true },
  { id: "transcripts", label: msg`Transcripts`, sub: msg`The words in your recordings, for cuts and captions`, opens: true },
  { id: "pictures", label: msg`Pictures`, sub: msg`Images for anything you make`, opens: true },
  { id: "video", label: msg`Video`, sub: msg`Short clips for anything you make`, opens: true },
  { id: "scheduled", label: msg`Scheduled runs`, sub: msg`Your weekly brief, while Duct is closed`, opens: false },
];

const SCHEDULED_WHILE_OPEN = msg`Your weekly brief, on its schedule`;

export function jobFor(requested) {
  return JOBS.find((job) => job.id === requested && job.opens) || null;
}

/** What to offer when a job is not set up. */
export const FIX_ADD_KEY = "add-key";
export const FIX_SIGN_IN = "sign-in";
// This computer can do the job once its model is downloaded (`lib/localModels.js`).
export const FIX_TURN_ON = "turn-on";

/**
 * What a source costs the person, said the same way on every card and row.
 * A plan is "included" and never "$0": its price is flat, and zero reads as
 * free forever.
 */
export const COST = {
  subscription: msg`Included in your plan`,
  user: msg`Pay as you go`,
  stored: msg`Pay as you go`,
  env: msg`Pay as you go`,
  cloud: msg`Paid by Duct`,
  instance: msg`Free`,
};
// A server the reader brings bills however its host bills, or not at all.
const COST_OWN_SERVER = msg`Billed by its host`;
const OWN_SERVER = "openai_compatible";

/** The kinds of work a key adds (`can` on a status row), as the page says them. */
const CAN_WORDS = {
  writing: msg`writing`,
  pictures: msg`pictures`,
  video: msg`video`,
  transcripts: msg`transcripts`,
};

/** "Writing, pictures and video", in the reader's language and its own list grammar. */
export function sentenceList(words, locale) {
  const items = words.filter(Boolean);
  if (!items.length) return "";
  let joined;
  try {
    joined = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
  } catch {
    joined = items.join(", ");
  }
  return joined.charAt(0).toLocaleUpperCase(locale) + joined.slice(1);
}

/** What a provider's key adds, as one line: "Writing, pictures, video and transcripts". */
export function addsLine(i18n, row) {
  const words = (row?.can ?? []).map((code) => (CAN_WORDS[code] ? i18n._(CAN_WORDS[code]) : ""));
  return sentenceList(words, i18n.locale);
}

/** The name a person knows a source by: the plan by its own name, a key by its vendor. */
export function sourceName(row) {
  if (!row) return "";
  if (row.source === "subscription") return planLabel(row.plan_type);
  return row.label || row.id;
}

/** What a source costs, as a message: the line under its name on every card. */
export function costOf(row) {
  if (row.id === OWN_SERVER) return COST_OWN_SERVER;
  return COST[row.source] || COST.user;
}

// The reader's own first: what they signed in with, then what they pasted,
// then what was already there.
const SOURCE_ORDER = ["subscription", "stored", "user", "env", "cloud", "instance"];

/**
 * One card per place AI comes from. `jobs` is `jobStates`' answer; each card
 * lists the jobs it is doing right now, which is the only description that
 * stays true when a second key arrives.
 */
export function sources(providers, jobs = []) {
  return (providers ?? [])
    .filter((row) => row.source && row.source !== "none")
    .map((row) => ({
      id: row.id,
      name: sourceName(row),
      source: row.source,
      cost: costOf(row),
      does: jobs.filter((job) => job.ready && job.providers.includes(row.id)).map((job) => job.id),
    }))
    .sort((a, b) => SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source));
}

function media(job, pick) {
  if (!pick) return { ...job, pending: true, ready: false, providers: [] };
  return { ...job, pending: false, ready: Boolean(pick.provider), providers: pick.provider ? [pick.provider] : [] };
}

/**
 * The five rows. `pending` until the server has answered for that row: a row
 * that says "Add a key" for the half second before the status arrives is a
 * wrong instruction, shown to exactly the people who have a key.
 *
 * @param preview         `/models/preview`: what each tier would run.
 * @param status          `/providers/status`: `images`, `videos`, `speech`, `scheduled`.
 * @param providerOfModel model id → provider id, from the catalogue.
 * @param canSignIn       the desktop app can offer "Continue with ChatGPT".
 * @param local           the shell's `local_models` answer, or null: what this computer can run.
 * @param localUse        where the person chose to run each job on this computer (`{ transcripts: "online" }`).
 * @param localFallback   the jobs she let a key finish when this computer cannot (`{ transcripts: true }`).
 */
export function jobStates({ preview, status, providerOfModel = () => "", canSignIn = false, local = null, localUse = {}, localFallback = {} }) {
  return JOBS.map((job) => {
    if (job.id === "thinking") {
      const tiers = preview?.tiers;
      if (!tiers) return { ...job, pending: true, ready: false, providers: [] };
      // A tier with no key of its own still runs when one below it does
      // (`serves`); the row names whoever really does the work.
      const serving = tiers
        .map((row) => (row.runnable ? row.provider : row.serves ? providerOfModel(row.serves.model) : ""))
        .filter(Boolean);
      const providers = [...new Set(serving)];
      return {
        ...job,
        pending: false,
        ready: providers.length > 0,
        providers,
        // Some of the three run on another tier's model: true, and worth a
        // look, but not a reason to call the job broken.
        degraded: providers.length > 0 && tiers.some((row) => !row.runnable),
        fix: canSignIn ? FIX_SIGN_IN : FIX_ADD_KEY,
      };
    }
    if (job.id === "transcripts") {
      const online = { ...media(job, status?.speech), fix: FIX_ADD_KEY };
      const mine = local?.supported ? local.models?.find((model) => model.job === "transcripts") : null;
      if (!mine) return online;
      // The server cannot know what is on this computer, so this one row is
      // joined here, by the rule the editor's run follows (`placeFor`).
      const { place, blocked } = placeFor({
        use: localUse.transcripts,
        hereReady: mine.state === "ready",
        onlineReady: online.ready,
        mayFallBack: Boolean(localFallback.transcripts),
      });
      if (place === PLACE_MAC) return { ...job, pending: false, ready: true, providers: [], here: true };
      if (online.pending && !blocked) return online;
      if (place === PLACE_ONLINE) return online;
      // She chose this computer and it is not ready, or nothing can do the
      // job yet: the row offers the set-up, never a provider that will not run.
      return { ...job, pending: false, ready: false, providers: [], waiting: mine.state === "downloading", failed: mine.state === "failed", fix: FIX_TURN_ON, turnOn: mine.id };
    }
    if (job.id === "pictures") return { ...media(job, status?.images), fix: FIX_ADD_KEY };
    if (job.id === "video") return { ...media(job, status?.videos), fix: FIX_ADD_KEY };
    const scheduled = media(job, status?.scheduled);
    const whileOpen = Boolean(status?.scheduled?.while_open);
    // A key kept on this computer runs them only while the app is open, so
    // the row must not also promise "while Duct is closed".
    return { ...scheduled, whileOpen, sub: whileOpen ? SCHEDULED_WHILE_OPEN : job.sub, fix: FIX_ADD_KEY };
  });
}

/** "2 of 5 set up", as the two numbers; null while any row is still pending. */
export function setUpCount(jobs) {
  if (!jobs.length || jobs.some((job) => job.pending)) return null;
  return { ready: jobs.filter((job) => job.ready).length, total: jobs.length };
}

/**
 * Accounts, split into what the person has and what they could add. A key
 * Duct was sent but cannot accept (`key_mismatch`) is something they have, and
 * have to go and remove, so it sits with the first group.
 */
export function splitAccounts(entries, providersById) {
  const have = [];
  const add = [];
  for (const entry of entries) {
    const row = providersById?.[entry.statusId];
    if (row && (row.source !== "none" || row.key_mismatch)) have.push(entry);
    else add.push(entry);
  }
  return { have, add };
}
