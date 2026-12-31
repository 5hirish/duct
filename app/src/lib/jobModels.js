/**
 * A job opened from Your AI: the places it can run, and the models in each.
 *
 * A job (pictures, video, transcripts) runs in one of two places: on this
 * computer, or online on an account the person brought. The page draws a card
 * per place and, under the cards, the models of the place being looked at. A
 * person picks the place and, inside it, the model; each place keeps its own.
 *
 * Nothing about a model is typed here. Its name, sizes, reference pictures,
 * price, and whether it is open or retired come from the catalogue
 * (`/models/catalogue`), which the backend builds from generated facts
 * (`agents/media_facts.py` from OpenRouter's public catalogue,
 * `agents/local_facts.py` from Hugging Face). What no feed holds is not shown:
 * Google and OpenAI bill a picture by its tokens, so those rows say "By size"
 * and carry no number.
 *
 * A label is a rule over those facts, never a judgement someone typed:
 *   Most private  the model runs on this computer
 *   Lowest price  the cheapest in its list, only when every model has a price
 *   Vector files  the only one in its list whose pictures are vectors
 *   Retired       its maker retired it; it stays listed, last, until it stops
 *
 * Open before closed is the house rule: an open model is listed first in its
 * group, and a place whose models are all open says so on its card.
 *
 * Pure on purpose, like `yourAi.js`: this arranges answers and decides
 * nothing about what runs, so it is tested without a browser.
 */
import { msg } from "@lingui/core/macro";
import { JOB_TRANSCRIPTS, PLACE_MAC, PLACE_ONLINE, placeFor, speechSetUp } from "./localModels.js";

export { PLACE_MAC, PLACE_ONLINE };

/** The jobs with a page of this kind. Thinking and writing keeps its own (three modes). */
export const PLACE_JOBS = ["transcripts", "pictures", "video"];

export const LABEL_COPY = {
  private: msg`Most private`,
  cheapest: msg`Lowest price`,
  vector: msg`Vector files`,
  retired: msg`Retired`,
};

// ---------------------------------------------------------------------------
// Will it run on this computer
// ---------------------------------------------------------------------------

export const FIT_WELL = "well";
export const FIT_SLOW = "slow";
export const FIT_TOO_BIG = "too-big";
// A model is held in memory while it runs, beside everything else the computer
// is doing. Half the memory or less leaves room; up to three quarters runs
// with the rest squeezed; more does not fit. The two numbers are real (what
// the model was measured to need, this computer's memory); the two thresholds
// are a rule of thumb, to tune when a model has been timed on a small machine.
const FIT_WELL_SHARE = 0.5;
const FIT_SLOW_SHARE = 0.75;

export const FIT_COPY = {
  [FIT_WELL]: msg`Runs well`,
  [FIT_SLOW]: msg`Runs slowly`,
  [FIT_TOO_BIG]: msg`Too big`,
};

/** How a model of `bytes` sits in `memoryBytes`, or null when either is unknown. */
export function fitOf(bytes, memoryBytes) {
  if (!(bytes > 0) || !(memoryBytes > 0)) return null;
  const share = bytes / memoryBytes;
  const verdict = share <= FIT_WELL_SHARE ? FIT_WELL : share <= FIT_SLOW_SHARE ? FIT_SLOW : FIT_TOO_BIG;
  return { verdict, share: Math.min(1, share), bytes, memoryBytes };
}

// ---------------------------------------------------------------------------
// Price
// ---------------------------------------------------------------------------

export const PRICE_EXACT = "exact";
export const PRICE_FROM = "from";
export const PRICE_BY_SIZE = "by-size";
export const PRICE_FREE = "free";

// A transcript's price is said for a video of ten minutes: the size of thing
// a person records, where "per hour" makes them divide.
const SAMPLE_VIDEO_HOURS = 10 / 60;

/** What one picture costs, as the feed bills it. */
function picturePrice(price) {
  if (!price) return { kind: null, usd: null };
  // Tokens depend on the picture's size and detail, so there is no one number.
  if (price.unit === "token") return { kind: PRICE_BY_SIZE, usd: null };
  if (!(price.usd > 0)) return { kind: null, usd: null };
  // A reference the model cannot run without is part of every picture's price.
  const usd = price.usd + (price.reference_usd || 0);
  // Per megapixel is the price of a standard, one-megapixel picture.
  return { kind: price.usd_max > price.usd ? PRICE_FROM : PRICE_EXACT, usd };
}

// ---------------------------------------------------------------------------
// What a model can do, as points (a card) and one line (a row)
// ---------------------------------------------------------------------------

const point = (ok, text) => ({ ok, text });

/** "4K" beats "2K" beats "1K": the feed lists sizes as words, not numbers. */
function largest(sizes) {
  const rank = (size) => parseFloat(size) * (/k$/i.test(size) ? 1000 : 1);
  return [...sizes].sort((a, b) => rank(b) - rank(a))[0];
}

function pictureFacts(model) {
  const points = [];
  const line = [];
  const sizes = model.sizes ?? [];
  const size = sizes.length ? largest(sizes) : "";
  if (sizes.length > 1) {
    points.push(point(true, msg`Pictures up to ${size}`));
    line.push(msg`Up to ${size}`);
  } else if (sizes.length === 1) {
    points.push(point(false, msg`${size} pictures only`));
    line.push(msg`${size} only`);
  }
  const most = model.references?.max ?? 0;
  if (model.references?.min >= 1) {
    points.push(point(true, msg`Copies the style of a picture you give it`));
    line.push(msg`In the style of a picture you give it`);
  } else if (most > 1) {
    points.push(point(true, msg`Takes up to ${most} reference pictures`));
    line.push(msg`${most} reference pictures`);
  } else if (most === 1) {
    points.push(point(true, msg`Takes a reference picture`));
    line.push(msg`One reference picture`);
  }
  if (model.vector) {
    points.push(point(true, msg`Vector files you can resize`));
  } else if (model.transparent) {
    points.push(point(true, msg`See-through backgrounds`));
    line.push(msg`See-through backgrounds`);
  }
  return { points, line };
}

const RETIRED_POINT = point(false, msg`Retired by its maker. Still works for now.`);
const RETIRED_LINE = msg`Still works for now`;

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

// What a job would spend on a status row. `media` is the server's own answer;
// the one credential that connects and cannot make media is the ChatGPT plan.
function canRunMedia(row) {
  if (!row) return false;
  if (row.media) return row.media !== "none";
  return Boolean(row.source) && row.source !== "none" && row.source !== "subscription";
}

function onlineModel(jobId, model, providersById) {
  const row = providersById?.[model.provider];
  const ready = canRunMedia(row);
  const facts = jobId === "pictures" ? pictureFacts(model) : { points: [], line: [] };
  let price = { kind: null, usd: null };
  if (jobId === "pictures") price = picturePrice(model.price);
  if (jobId === "transcripts" && model.usd_per_hour > 0) {
    price = { kind: PRICE_EXACT, usd: model.usd_per_hour * SAMPLE_VIDEO_HOURS };
  }
  if (jobId === "transcripts") {
    // What Duct found when it ran each on real recordings (service/speech.py):
    // said only for the ones it ran.
    if (model.measured) {
      facts.points.push(point(true, msg`Keeps every “um”, so cuts land on the word`));
      facts.line.push(msg`Keeps every “um”`);
    } else {
      facts.points.push(point(false, msg`Not yet tested by Duct on recordings`));
      facts.line.push(msg`Not yet tested by Duct on recordings`);
    }
    const sentTo = row?.label || model.label || model.provider;
    facts.points.push(point(false, msg`The sound is sent to ${sentTo}`));
  }
  if (model.retired) {
    facts.points.push(RETIRED_POINT);
    facts.line.splice(0, facts.line.length, RETIRED_LINE);
  }
  return {
    id: model.id,
    place: PLACE_ONLINE,
    name: model.name || model.label || model.id,
    mark: model.provider,
    provider: model.provider,
    providerName: row?.label || model.provider,
    ready,
    needs: ready ? null : "key",
    open: Boolean(model.open),
    retired: Boolean(model.retired),
    vector: Boolean(model.vector),
    isDefault: Boolean(model.default),
    price,
    points: facts.points,
    line: facts.line,
    fit: null,
  };
}

/**
 * A model that runs on this computer: the catalogue's facts about it joined
 * to what the shell says is on the disk.
 *
 * @param fact  a `local_models` row from the catalogue (name, maker, languages).
 * @param held  the shell's row for the same id (`state`, `bytes`, `doneBytes`), or undefined.
 * @param mayGoOnline  she let the job go online when this computer cannot finish it.
 */
function localModel(fact, held, device, mayGoOnline) {
  const bytes = held?.bytes || fact.bytes || 0;
  const state = held?.state || "absent";
  // "Never" is only said while it is true.
  const points = [point(true, mayGoOnline ? msg`Goes online only when this computer can’t finish` : msg`The recording never leaves this computer`)];
  const line = [];
  const maker = fact.maker_name || fact.maker || "";
  if (maker) line.push(maker);
  const languages = fact.language_count || 0;
  if (languages > 1) {
    points.push(point(true, msg`${languages} languages`));
    line.push(msg`${languages} languages`);
  }
  return {
    id: fact.id,
    job: fact.job,
    place: PLACE_MAC,
    name: fact.name || fact.id,
    mark: PLACE_MAC,
    provider: "",
    providerName: "",
    ready: state === "ready",
    needs: state === "ready" ? null : "download",
    state,
    doneBytes: held?.doneBytes || 0,
    error: held?.error || null,
    // The shell's own rows when this is a set-up in two parts, for the presses that start and stop it.
    parts: held?.parts,
    bytes,
    // Whose work it is and on what terms: an open licence asks that both be said.
    maker,
    licence: fact.licence || "",
    open: Boolean(fact.open),
    retired: false,
    vector: false,
    isDefault: true,
    price: { kind: PRICE_FREE, usd: 0 },
    points,
    line,
    // What it needs while it works, as measured (the shell's manifest); the
    // download's size only where no measurement is known.
    fit: fitOf(held?.memoryBytes || bytes, device?.memoryBytes),
  };
}

/** The labels a list's models carry, by the rules in this file's header. */
function withLabels(models) {
  const live = models.filter((model) => !model.retired);
  const priced = live.every((model) => model.price.usd != null && model.price.kind !== PRICE_FREE);
  const cheapest = priced && live.length > 1 ? Math.min(...live.map((model) => model.price.usd)) : null;
  const vectors = live.filter((model) => model.vector);
  return models.map((model) => {
    let label = null;
    if (model.retired) label = "retired";
    else if (model.place === PLACE_MAC) label = "private";
    else if (cheapest != null && model.price.usd === cheapest && live.filter((other) => other.price.usd === cheapest).length === 1) label = "cheapest";
    else if (model.vector && vectors.length === 1) label = "vector";
    return { ...model, label };
  });
}

const CATALOGUE_KEY = { pictures: "image_models", video: "video_models", transcripts: "speech_models" };
const STATUS_KEY = { pictures: "images", video: "videos", transcripts: "speech" };

/**
 * The places a job can run, each with its models and the one it would use.
 *
 * @param jobId          "transcripts" | "pictures" | "video"
 * @param catalogue      `/models/catalogue`
 * @param providersById  `/providers/status` rows by id
 * @param status         `/providers/status`: `images`, `videos`, `speech`
 * @param pick           the saved online model id for this job, or ""
 * @param local          the shell's `local_models` answer, or null outside the desktop app
 * @param use            the place the person chose for this job on this computer, or ""
 * @param fallback       she let the job go online when this computer cannot finish it
 */
export function jobPlaces({ jobId, catalogue, providersById = {}, status, pick = "", local = null, use = "", fallback = false }) {
  const online = withLabels((catalogue?.[CATALOGUE_KEY[jobId]] ?? []).map((model) => onlineModel(jobId, model, providersById)));
  // What a run will spend is the server's answer, never the saved pick: a pick
  // whose key is gone falls through on the server, and the card that is lit
  // has to be the one that gets the bill.
  const running = status?.[STATUS_KEY[jobId]];
  const onlineInUse =
    online.find((model) => model.ready && model.id === running?.model && model.provider === running?.provider) ||
    online.find((model) => model.ready && model.id === pick) ||
    online.find((model) => model.ready) ||
    null;
  // With nothing ready the card still stands for a model: the one Duct would
  // reach for first, so its button names the key worth adding.
  const onlineOffer = onlineInUse || online.find((model) => model.id === pick) || online.find((model) => model.isDefault) || online[0] || null;

  // The transcript model is held as its whole set-up (`speechSetUp`): while
  // the model it brings is still arriving it is not ready here either, so
  // this page cannot light a card the editor's run would not use.
  const setUp = jobId === JOB_TRANSCRIPTS ? speechSetUp(local) : null;
  const held = Object.fromEntries((local?.models ?? []).map((row) => [row.id, row.id === setUp?.id ? setUp : row]));
  const mac = local?.supported
    ? withLabels(
        (catalogue?.local_models ?? [])
          .filter((fact) => fact.job === jobId && held[fact.id])
          .map((fact) => localModel(fact, held[fact.id], local.device, Boolean(fallback && onlineInUse)))
      )
    : [];
  const macInUse = mac.find((model) => model.ready) || null;

  const places = [];
  if (mac.length) {
    places.push({ id: PLACE_MAC, models: mac, model: macInUse, offer: macInUse || mac[0], allOpen: mac.every((model) => model.open) });
  }
  if (online.length) {
    places.push({ id: PLACE_ONLINE, models: online, model: onlineInUse, offer: onlineOffer, allOpen: online.every((model) => model.open) });
  }
  // The same rule the editor's run follows (`placeFor`), so the card that is
  // lit is the place the next job goes. `waiting` is this computer chosen and
  // not ready: no card is lit, because nothing will run until it is.
  const { place: inUse, blocked: waiting } = placeFor({
    use,
    hereReady: Boolean(macInUse),
    onlineReady: Boolean(onlineInUse),
    mayFallBack: Boolean(fallback),
  });
  return { places, inUse, waiting };
}

// ---------------------------------------------------------------------------
// The list under the cards
// ---------------------------------------------------------------------------

export const ORDER_SUGGESTED = "";
export const ORDER_PRICE = "price";

/** Whether a list has prices worth ordering by: at least two that differ. */
export function canOrderByPrice(models) {
  const prices = new Set(models.filter((model) => model.price.usd != null && model.price.kind !== PRICE_FREE).map((model) => model.price.usd));
  return prices.size > 1;
}

function ordered(models, order) {
  const live = models.filter((model) => !model.retired);
  const retired = models.filter((model) => model.retired);
  const sorted =
    order === ORDER_PRICE
      ? // A model with no list price goes after the priced ones.
        [...live].sort((a, b) => (a.price.usd ?? Infinity) - (b.price.usd ?? Infinity) || 0)
      : [...live.filter((model) => model.open), ...live.filter((model) => !model.open)];
  return [...sorted, ...retired];
}

/**
 * A place's models as the list shows them: the ones matching the search, in
 * two groups (ready, then what a key or a download would add), each in the
 * asked order with retired models last.
 *
 * `textOf` gives the words a model is searched by, in the reader's language;
 * the page supplies it because the line under a model is translated there.
 */
export function listGroups(models, { query = "", order = ORDER_SUGGESTED, textOf = (model) => model.name } = {}) {
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? models.filter((model) => textOf(model).toLocaleLowerCase().includes(needle)) : models;
  const groups = [
    { id: "ready", models: ordered(shown.filter((model) => model.ready), order) },
    { id: "needs", models: ordered(shown.filter((model) => !model.ready), order) },
  ];
  return groups.filter((group) => group.models.length);
}
