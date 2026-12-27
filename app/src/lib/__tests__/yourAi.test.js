import { describe, expect, it } from "vitest";
import {
  FIX_ADD_KEY,
  FIX_TURN_ON,
  FIX_SIGN_IN,
  addsLine,
  jobFor,
  jobStates,
  sentenceList,
  setUpCount,
  sourceName,
  sources,
  splitAccounts,
  tabFor,
} from "../yourAi.js";

const i18n = { locale: "en", _: (descriptor) => descriptor.message ?? descriptor.id ?? descriptor };
const PROVIDER_OF = { "gpt-6-luna": "openai", "gemini-4-neon": "google_genai" };
const providerOfModel = (id) => PROVIDER_OF[id] || "";
const NONE = { provider: null, model: null, source: "none" };

/** A ChatGPT Go plan and nothing else: the case the page exists for. */
const PLAN_ONLY = {
  preview: {
    tiers: [
      { id: "heavy", provider: "openai", runnable: true },
      { id: "standard", provider: "openai", runnable: true },
      { id: "light", provider: "openai", runnable: true },
    ],
  },
  status: { images: NONE, videos: NONE, speech: NONE, scheduled: { ...NONE, while_open: false } },
};
const PLAN_ROW = { id: "openai", label: "OpenAI", source: "subscription", plan_type: "go", can: ["writing", "pictures"] };
const GEMINI_ROW = { id: "google_genai", label: "Google Gemini", source: "user", can: ["writing", "pictures", "video", "transcripts"] };

const byId = (jobs) => Object.fromEntries(jobs.map((job) => [job.id, job]));

describe("tabs", () => {
  it("keeps the links the old page handed out", () => {
    expect(tabFor("tiers")).toBe("where");
    expect(tabFor("providers")).toBe("accounts");
    expect(tabFor("usage")).toBe("usage");
  });
  it("opens on the first tab for a typo or nothing", () => {
    expect(tabFor("billing")).toBe("where");
    expect(tabFor(null)).toBe("where");
  });
  it("opens only a job that has something to choose", () => {
    expect(jobFor("pictures")?.id).toBe("pictures");
    expect(jobFor("transcripts")?.id).toBe("transcripts");
    // An answer only: nothing to choose about a run nobody starts.
    expect(jobFor("scheduled")).toBeNull();
    expect(jobFor("nonsense")).toBeNull();
  });
});

describe("transcripts on this computer", () => {
  const computer = (state) => ({ supported: true, models: [{ id: "parakeet-v3", job: "transcripts", state }] });
  const transcripts = (over) => byId(jobStates({ ...PLAN_ONLY, providerOfModel, ...over })).transcripts;
  const KEYED = { ...PLAN_ONLY.status, speech: { provider: "google_genai", model: "gemini-transcribe-1", source: "stored" } };

  it("is set up by the computer alone, with no key", () => {
    expect(transcripts({ local: computer("ready") })).toMatchObject({ ready: true, here: true, providers: [] });
  });
  it("offers the computer before a key, and waits while it downloads", () => {
    expect(transcripts({ local: computer("absent") })).toMatchObject({ ready: false, fix: FIX_TURN_ON, turnOn: "parakeet-v3", waiting: false });
    expect(transcripts({ local: computer("downloading") })).toMatchObject({ ready: false, waiting: true });
    // A computer that cannot run a model is not offered.
    expect(transcripts({ local: { supported: false, models: [] } })).toMatchObject({ fix: FIX_ADD_KEY });
  });
  it("runs here before a key she has, unless she chose online", () => {
    expect(transcripts({ status: KEYED, local: computer("ready") })).toMatchObject({ here: true });
    expect(transcripts({ status: KEYED, local: computer("ready"), localUse: { transcripts: "online" } })).toMatchObject({ ready: true, providers: ["google_genai"] });
    expect(transcripts({ status: KEYED, local: computer("absent") })).toMatchObject({ ready: true, providers: ["google_genai"] });
  });
});

describe("jobStates", () => {
  it("says a plan alone thinks and writes, and nothing else", () => {
    const jobs = byId(jobStates({ ...PLAN_ONLY, providerOfModel }));
    expect(jobs.thinking).toMatchObject({ ready: true, providers: ["openai"] });
    for (const id of ["transcripts", "pictures", "video", "scheduled"]) {
      expect(jobs[id]).toMatchObject({ ready: false, pending: false, fix: FIX_ADD_KEY });
    }
    expect(setUpCount(Object.values(jobs))).toEqual({ ready: 1, total: 5 });
  });

  it("names where each job runs once a key covers it", () => {
    const pick = { provider: "google_genai", model: "m", source: "user" };
    const jobs = byId(
      jobStates({
        preview: PLAN_ONLY.preview,
        status: { images: pick, videos: pick, speech: pick, scheduled: { ...pick, while_open: true } },
        providerOfModel,
      })
    );
    expect(jobs.pictures.providers).toEqual(["google_genai"]);
    expect(jobs.scheduled).toMatchObject({ ready: true, whileOpen: true });
    expect(setUpCount(Object.values(jobs))).toEqual({ ready: 5, total: 5 });
  });

  it("names who really does the work when a tier falls through", () => {
    const preview = {
      tiers: [
        { id: "heavy", provider: "anthropic", runnable: false, serves: { model: "gemini-4-neon" } },
        { id: "standard", provider: "google_genai", runnable: true },
        { id: "light", provider: "google_genai", runnable: true },
      ],
    };
    const thinking = byId(jobStates({ preview, status: PLAN_ONLY.status, providerOfModel })).thinking;
    expect(thinking).toMatchObject({ ready: true, providers: ["google_genai"], degraded: true });
  });

  it("offers the ChatGPT sign-in only where the app can do it", () => {
    const preview = { tiers: [{ id: "standard", provider: "openai", runnable: false, serves: null }] };
    const web = byId(jobStates({ preview, status: PLAN_ONLY.status, providerOfModel })).thinking;
    const desktop = byId(jobStates({ preview, status: PLAN_ONLY.status, providerOfModel, canSignIn: true })).thinking;
    expect(web).toMatchObject({ ready: false, fix: FIX_ADD_KEY });
    expect(desktop.fix).toBe(FIX_SIGN_IN);
  });

  it("does not promise runs while Duct is closed when the key lives on this computer", () => {
    const closed = jobStates({ preview: { tiers: [] }, status: { scheduled: { ready: true, providers: ["anthropic"] } } }).at(-1);
    const open = jobStates({ preview: { tiers: [] }, status: { scheduled: { ready: true, providers: ["anthropic"], while_open: true } } }).at(-1);
    expect(i18n._(closed.sub)).toBe("Your weekly brief, while Duct is closed");
    expect(i18n._(open.sub)).toBe("Your weekly brief, on its schedule");
  });

  it("claims nothing before the server has answered", () => {
    const jobs = jobStates({ preview: null, status: null });
    expect(jobs.every((job) => job.pending && !job.ready)).toBe(true);
    expect(setUpCount(jobs)).toBeNull();
  });
});

describe("sources", () => {
  it("calls a plan by its own name and a key by its vendor", () => {
    expect(sourceName(PLAN_ROW)).toBe("ChatGPT Go");
    expect(sourceName({ ...PLAN_ROW, plan_type: "" })).toBe("ChatGPT");
    expect(sourceName(GEMINI_ROW)).toBe("Google Gemini");
  });

  it("puts the plan first, with what each source is doing now", () => {
    const pick = { provider: "google_genai", model: "m", source: "user" };
    const jobs = jobStates({
      preview: PLAN_ONLY.preview,
      status: { images: pick, videos: pick, speech: NONE, scheduled: { ...NONE, while_open: false } },
      providerOfModel,
    });
    const cards = sources([GEMINI_ROW, PLAN_ROW, { id: "xai", label: "xAI", source: "none" }], jobs);
    expect(cards.map((card) => card.id)).toEqual(["openai", "google_genai"]);
    expect(cards[0]).toMatchObject({ name: "ChatGPT Go", does: ["thinking"] });
    expect(i18n._(cards[0].cost)).toBe("Included in your plan");
    expect(cards[1].does).toEqual(["pictures", "video"]);
    expect(i18n._(cards[1].cost)).toBe("Pay as you go");
  });

  it("makes no price claim for a server the reader brings", () => {
    const [card] = sources([{ id: "openai_compatible", label: "Bring your own provider", source: "user" }]);
    expect(i18n._(card.cost)).toBe("Billed by its host");
  });
});

describe("what a key adds", () => {
  it("reads as one line", () => {
    expect(addsLine(i18n, GEMINI_ROW)).toBe("Writing, pictures, video, and transcripts");
    expect(addsLine(i18n, { can: ["writing"] })).toBe("Writing");
    expect(addsLine(i18n, {})).toBe("");
  });
  it("uses the language's own list grammar", () => {
    expect(sentenceList(["texto", "imágenes", "vídeo"], "es")).toBe("Texto, imágenes y vídeo");
  });
});

describe("splitAccounts", () => {
  it("keeps a key Duct cannot accept with what you have, so it gets removed", () => {
    const entries = [{ statusId: "openai" }, { statusId: "anthropic" }, { statusId: "xai" }];
    const rows = {
      openai: { source: "subscription" },
      anthropic: { source: "none", key_mismatch: true },
      xai: { source: "none" },
    };
    const { have, add } = splitAccounts(entries, rows);
    expect(have.map((e) => e.statusId)).toEqual(["openai", "anthropic"]);
    expect(add.map((e) => e.statusId)).toEqual(["xai"]);
  });
  it("offers everything while the server has not answered", () => {
    expect(splitAccounts([{ statusId: "openai" }], {}).add).toHaveLength(1);
  });
});
