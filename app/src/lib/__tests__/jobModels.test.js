import { describe, expect, it } from "vitest";
import {
  FIT_SLOW,
  FIT_TOO_BIG,
  FIT_WELL,
  ORDER_PRICE,
  PLACE_MAC,
  PLACE_ONLINE,
  PRICE_BY_SIZE,
  PRICE_EXACT,
  PRICE_FREE,
  PRICE_FROM,
  canOrderByPrice,
  fitOf,
  jobPlaces,
  listGroups,
} from "../jobModels.js";

const GB = 1024 ** 3;

// The catalogue as the backend builds it from the feeds (agents/media_facts.py, agents/local_facts.py).
const picture = (id, provider, over = {}) => ({
  id, provider, label: id, name: id, default: false, sizes: [], references: null, transparent: false, vector: false, price: null, open: false, retired: false, ...over,
});
const CATALOGUE = {
  image_models: [
    picture("nano", "google_genai", { default: true, sizes: ["1K", "2K", "4K"], references: { min: 0, max: 14 }, price: { unit: "token", usd: 0.00003 } }),
    picture("lite", "google_genai", { sizes: ["1K"], references: { min: 0, max: 14 }, price: { unit: "token", usd: 0.00003 } }),
    picture("old", "openai", { references: { min: 0, max: 16 }, price: { unit: "token", usd: 0.00003 }, retired: true }),
    picture("grok", "xai", { sizes: ["1K", "2K"], references: { min: 0, max: 5 }, price: { unit: "image", usd: 0.04, usd_max: 0.08 } }),
    picture("seedream", "openrouter", { transparent: true, price: { unit: "image", usd: 0.045, usd_max: null } }),
    picture("flux", "openrouter", { price: { unit: "megapixel", usd: 0.03 } }),
    picture("recraft", "openrouter", { vector: true, references: { min: 1, max: 10 }, price: { unit: "image", usd: 0.05, reference_usd: 0.005 } }),
  ],
  speech_models: [
    { id: "nvidia/parakeet-tdt-0.6b-v3", provider: "openrouter", label: "OpenRouter", name: "Parakeet TDT 0.6B v3", usd_per_hour: 0.09, measured: true, open: true },
    { id: "gemini-transcribe-1", provider: "google_genai", label: "Google Gemini", name: "Gemini Transcribe", usd_per_hour: 0.19, measured: false, open: false },
    { id: "grok-voice-transcribe-2.0", provider: "xai", label: "xAI", name: "Grok Transcribe", usd_per_hour: 0.1, measured: false, open: false },
  ],
  local_models: [
    { id: "parakeet-v3", job: "transcripts", name: "Parakeet v3", maker: "nvidia", maker_name: "NVIDIA", licence: "cc-by-4.0", open: true, language_count: 25, bytes: 660_000_000 },
  ],
};
const KEYS = {
  google_genai: { id: "google_genai", label: "Google Gemini", source: "stored", media: "stored" },
  openai: { id: "openai", label: "OpenAI", source: "subscription", media: "none" },
  xai: { id: "xai", label: "xAI", source: "none", media: "none" },
  openrouter: { id: "openrouter", label: "OpenRouter", source: "none", media: "none" },
};
const shell = (state, over = {}) => ({
  supported: true,
  device: { name: "Maya’s MacBook Air", chip: "Apple M1", memoryBytes: 8 * GB, freeBytes: 200 * GB },
  models: [{ id: "parakeet-v3", job: "transcripts", state, bytes: 660_000_000, doneBytes: 0, ...over }],
});
const pictures = (over = {}) => jobPlaces({ jobId: "pictures", catalogue: CATALOGUE, providersById: KEYS, status: { images: { provider: "google_genai", model: "nano" } }, ...over });
const byId = (place, id) => place.models.find((model) => model.id === id);
const said = (parts) => parts.map((part) => (typeof part === "string" ? part : part.message));

describe("will it run on this computer", () => {
  it("reads the download against the memory", () => {
    expect(fitOf(0.66 * GB, 8 * GB)).toMatchObject({ verdict: FIT_WELL });
    expect(fitOf(4.6 * GB, 8 * GB).verdict).toBe(FIT_SLOW);
    expect(fitOf(33 * GB, 8 * GB)).toMatchObject({ verdict: FIT_TOO_BIG, share: 1 });
    // No number, no verdict.
    expect(fitOf(0, 8 * GB)).toBeNull();
    expect(fitOf(GB, undefined)).toBeNull();
  });
});

describe("pictures", () => {
  it("has one place, online, lit on the model a run will spend", () => {
    const { places, inUse } = pictures();
    expect(places.map((place) => place.id)).toEqual([PLACE_ONLINE]);
    expect(inUse).toBe(PLACE_ONLINE);
    expect(places[0].model.id).toBe("nano");
    // A plan connects and cannot draw, so its models are not ready.
    expect(byId(places[0], "old").ready).toBe(false);
  });

  it("shows a price only where the maker charges per picture", () => {
    const [online] = pictures().places;
    expect(byId(online, "nano").price).toEqual({ kind: PRICE_BY_SIZE, usd: null });
    expect(byId(online, "grok").price).toEqual({ kind: PRICE_FROM, usd: 0.04 });
    expect(byId(online, "seedream").price).toEqual({ kind: PRICE_EXACT, usd: 0.045 });
    // One megapixel is a standard picture.
    expect(byId(online, "flux").price).toEqual({ kind: PRICE_EXACT, usd: 0.03 });
    // A reference it cannot run without is part of every picture.
    expect(byId(online, "recraft").price.usd).toBeCloseTo(0.055);
  });

  it("says what each can do from the feed's own fields", () => {
    const [online] = pictures().places;
    expect(said(byId(online, "nano").line)).toEqual(["Up to 4K", "14 reference pictures"]);
    expect(said(byId(online, "lite").line)).toEqual(["1K only", "14 reference pictures"]);
    expect(byId(online, "lite").points[0]).toMatchObject({ ok: false });
    expect(said(byId(online, "recraft").line)).toEqual(["In the style of a picture you give it"]);
    expect(said(byId(online, "seedream").line)).toEqual(["See-through backgrounds"]);
    expect(said(byId(online, "old").line)).toEqual(["Still works for now"]);
  });

  it("labels by rule: retired, the only vector model, and no cheapest while a price is missing", () => {
    const [online] = pictures().places;
    expect(byId(online, "old").label).toBe("retired");
    expect(byId(online, "recraft").label).toBe("vector");
    expect(online.models.filter((model) => model.label === "cheapest")).toEqual([]);
  });

  it("offers the model Duct would reach for when nothing can run", () => {
    const none = { ...KEYS, google_genai: { ...KEYS.google_genai, source: "none", media: "none" } };
    const { places, inUse } = pictures({ providersById: none, status: { images: { provider: null, model: null } } });
    expect(inUse).toBe("");
    expect(places[0].model).toBeNull();
    expect(places[0].offer.id).toBe("nano");
  });
});

describe("transcripts", () => {
  const transcripts = (over = {}) =>
    jobPlaces({ jobId: "transcripts", catalogue: CATALOGUE, providersById: KEYS, status: { speech: { provider: "google_genai", model: "gemini-transcribe-1" } }, ...over });

  it("has no computer outside the desktop app", () => {
    expect(transcripts().places.map((place) => place.id)).toEqual([PLACE_ONLINE]);
    expect(transcripts({ local: { supported: false, models: [] } }).places).toHaveLength(1);
  });

  it("uses the computer the moment its model is ready, unless she chose online", () => {
    const ready = transcripts({ local: shell("ready") });
    expect(ready.places.map((place) => place.id)).toEqual([PLACE_MAC, PLACE_ONLINE]);
    expect(ready.inUse).toBe(PLACE_MAC);
    expect(transcripts({ local: shell("ready"), use: PLACE_ONLINE }).inUse).toBe(PLACE_ONLINE);
    // Not downloaded yet: the card is an invitation, and online stays in use.
    const absent = transcripts({ local: shell("absent") });
    expect(absent.inUse).toBe(PLACE_ONLINE);
    expect(absent.places[0]).toMatchObject({ model: null, allOpen: true });
    expect(absent.places[0].offer).toMatchObject({ needs: "download", label: "private", open: true });
  });

  it("describes the computer's model from the feed and the shell", () => {
    const [mac] = transcripts({ local: shell("downloading", { doneBytes: 300_000_000 }) }).places;
    const model = mac.models[0];
    expect(model).toMatchObject({ name: "Parakeet v3", state: "downloading", doneBytes: 300_000_000, price: { kind: PRICE_FREE, usd: 0 } });
    expect(said(model.line)).toEqual(["NVIDIA", "25 languages"]);
    expect(model.fit.verdict).toBe(FIT_WELL);
    // The bar is drawn from what the model was measured to need, not from the size of its download.
    const measured = transcripts({ local: shell("ready", { memoryBytes: 2_200_000_000 }) }).places[0].models[0];
    expect(measured.fit).toMatchObject({ bytes: 2_200_000_000, verdict: FIT_WELL });
    expect(measured.bytes).toBe(660_000_000);
  });

  it("says a recording never leaves only while that is true", () => {
    const first = (over) => transcripts({ local: shell("ready"), ...over }).places[0].models[0].points[0];
    expect(said([first({}).text])).toEqual(["The recording never leaves this computer"]);
    expect(said([first({ fallback: true }).text])).toEqual(["Goes online only when this computer can’t finish"]);
    // The switch is on but nothing online can run: there is nowhere for it to go.
    expect(said([first({ fallback: true, status: { speech: null }, providersById: {} }).text])).toEqual(["The recording never leaves this computer"]);
  });

  it("prices ten minutes, finds the cheapest, and says which Duct has tested", () => {
    const online = transcripts().places.at(-1);
    const parakeet = byId(online, "nvidia/parakeet-tdt-0.6b-v3");
    expect(parakeet.price.usd).toBeCloseTo(0.015);
    expect(parakeet).toMatchObject({ label: "cheapest", open: true, ready: false, needs: "key" });
    expect(said(parakeet.line)).toEqual(["Keeps every “um”"]);
    expect(said(byId(online, "gemini-transcribe-1").line)).toEqual(["Not yet tested by Duct on recordings"]);
  });
});

describe("the list under the cards", () => {
  const [online] = pictures().places;
  const ids = (groups) => groups.map((group) => [group.id, group.models.map((model) => model.id)]);

  it("groups ready before the rest, with a retired model last", () => {
    expect(ids(listGroups(online.models))).toEqual([
      ["ready", ["nano", "lite"]],
      ["needs", ["grok", "seedream", "flux", "recraft", "old"]],
    ]);
  });

  it("orders by price on request, unpriced after priced", () => {
    expect(canOrderByPrice(online.models)).toBe(true);
    expect(ids(listGroups(online.models, { order: ORDER_PRICE }))[1]).toEqual(["needs", ["flux", "grok", "seedream", "recraft", "old"]]);
    expect(canOrderByPrice(online.models.filter((model) => model.price.usd == null))).toBe(false);
  });

  it("lists an open model first in its group", () => {
    const speech = jobPlaces({ jobId: "transcripts", catalogue: CATALOGUE, providersById: { ...KEYS, openrouter: { ...KEYS.openrouter, source: "stored", media: "stored" } }, status: { speech: { provider: "google_genai", model: "gemini-transcribe-1" } } }).places[0];
    expect(listGroups(speech.models)[0].models.map((model) => model.open)).toEqual([true, false]);
  });

  it("searches the words the page gives it", () => {
    const textOf = (model) => `${model.name} ${model.providerName}`;
    expect(ids(listGroups(online.models, { query: " XAI ", textOf }))).toEqual([["needs", ["grok"]]]);
    expect(listGroups(online.models, { query: "zzz", textOf })).toEqual([]);
  });
});
