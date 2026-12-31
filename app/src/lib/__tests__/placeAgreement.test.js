import { describe, expect, it } from "vitest";
import { speechPlan } from "../editorSpeech.js";
import { PLACE_MAC, PLACE_ONLINE, jobPlaces } from "../jobModels.js";
import { placeFor, readySpeechModel } from "../localModels.js";
import { jobStates } from "../yourAi.js";

// Three screens say where a transcript is made: the editor's plan (what a run
// does), Your AI's row (what the list claims) and the job's cards (which one
// is lit). They read one rule, `placeFor`; this holds them to it over every
// state a person can be in, so a card can never be lit for a place the next
// recording will not go to.

const STATES = ["absent", "downloading", "failed", "ready"];
const USES = ["", PLACE_MAC, PLACE_ONLINE];
const ONLINE = { provider: "google_genai", model: "gemini-transcribe-1", source: "stored" };
const NONE = { provider: null, model: null, source: "none" };

const CATALOGUE = {
  speech_models: [{ id: "gemini-transcribe-1", provider: "google_genai", label: "Google Gemini", name: "Gemini Transcribe", usd_per_hour: 0.19, measured: false, open: false }],
  local_models: [{ id: "parakeet-v3", job: "transcripts", name: "Parakeet v3", maker: "nvidia", licence: "cc-by-4.0", open: true, language_count: 25, bytes: 660_000_000 }],
};
const keys = (online) => ({ google_genai: { id: "google_genai", label: "Google Gemini", source: online ? "stored" : "none", media: online ? "stored" : "none" } });
// What the shell says of the model that finds word edges: nothing (a shell
// from before it), not here, arriving behind the transcript model as one
// set-up, arriving because she asked for it alone, or here.
const EDGES = [null, { state: "absent" }, { state: "downloading", chained: true }, { state: "downloading", chained: false }, { state: "ready" }];
const computer = (state, edges) => ({
  supported: true,
  device: { memoryBytes: 8 * 1024 ** 3, freeBytes: 200 * 1024 ** 3 },
  models: [
    { id: "parakeet-v3", job: "transcripts", state, bytes: 660_000_000, doneBytes: 0 },
    ...(edges ? [{ id: "wav2vec2-base-960h", job: "word_edges", bytes: 378_000_000, doneBytes: 0, chained: false, ...edges }] : []),
  ],
});

/** Every state, and what each of the three says of it. */
async function each(check) {
  for (const [state, edges] of STATES.flatMap((state) => EDGES.map((edges) => [state, edges]))) {
    for (const use of USES) {
      for (const online of [false, true]) {
        for (const fallback of [false, true]) {
          const local = computer(state, edges);
          const prefs = { use: use ? { transcripts: use } : {}, fallback: fallback ? { transcripts: true } : {} };
          // A ready model with no choice is adopted as her choice of this computer.
          const adopted = use || (state === "ready" ? PLACE_MAC : "");
          // Ready is the whole set-up: not while the model the transcripts bring is still arriving behind them.
          const rule = placeFor({ use: adopted, hereReady: Boolean(readySpeechModel(local)), onlineReady: online, mayFallBack: fallback });
          const plan = await speechPlan({ ask: async () => ({ provider: online ? "google_genai" : null, label: "Google Gemini" }), local: async () => local, prefs: () => prefs });
          const row = jobStates({ preview: { tiers: [] }, status: { images: NONE, videos: NONE, speech: online ? ONLINE : NONE, scheduled: NONE }, local, localUse: { transcripts: adopted }, localFallback: prefs.fallback }).find((job) => job.id === "transcripts");
          const cards = jobPlaces({ jobId: "transcripts", catalogue: CATALOGUE, providersById: keys(online), status: { speech: online ? ONLINE : NONE }, local, use: adopted, fallback });
          await check({ state: `${state}/${edges ? `${edges.state}${edges.chained ? " chained" : ""}` : "no edges"}`, use, online, fallback, rule, plan, row, cards });
        }
      }
    }
  }
}

describe("where a transcript is made, as three screens say it", () => {
  it("agrees on this computer, online, or nowhere, in every state", async () => {
    let seen = 0;
    await each(({ state, use, online, fallback, rule, plan, row, cards }) => {
      const where = `${state} use=${use || "none"} online=${online} fallback=${fallback}`;
      const planPlace = plan.blocked ? "" : plan.here ? PLACE_MAC : plan.provider ? PLACE_ONLINE : "";
      const rowPlace = row.here ? PLACE_MAC : row.ready ? PLACE_ONLINE : "";
      expect(planPlace, `the plan, ${where}`).toBe(rule.place);
      expect(rowPlace, `the row, ${where}`).toBe(rule.place);
      expect(cards.inUse, `the cards, ${where}`).toBe(rule.place);
      expect(Boolean(plan.blocked), `blocked, ${where}`).toBe(rule.blocked);
      expect(Boolean(cards.waiting), `waiting, ${where}`).toBe(rule.blocked);
      seen += 1;
    });
    expect(seen).toBe(STATES.length * EDGES.length * USES.length * 4);
  });

  it("never sends a recording online for someone who chose this computer and did not allow it", async () => {
    await each(({ use, fallback, plan, row, cards, state }) => {
      if (use !== PLACE_MAC || fallback) return;
      expect(plan.provider === "google_genai", state).toBe(false);
      expect(row.providers, state).toEqual([]);
      expect(cards.inUse, state).not.toBe(PLACE_ONLINE);
    });
  });
});
