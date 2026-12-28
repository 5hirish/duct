import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentSession, sendAgentMessage } from "../api";
import { contentSessionBody } from "../contentApi";
import { saveLocalFallback, saveLocalUse } from "../localModels";
import { PREFS_KEY } from "../userPreferences";

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const bodies = (fetch) => fetch.mock.calls.map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  const stored = new Map();
  vi.stubGlobal("localStorage", { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) });
  vi.stubGlobal("window", globalThis);
  // Saving a choice for this computer tells the page (`localModels.js`).
  vi.stubGlobal("dispatchEvent", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe("what a content session is opened with", () => {
  it("carries the dials in both modes, at Medium until someone moves them", () => {
    for (const mode of ["plan_month", "draft_post"]) {
      expect(contentSessionBody(mode, { projectId: "p1" }).user_preferences).toMatchObject({ thinking: "balanced", tier: "" });
    }
    localStorage.setItem(PREFS_KEY, JSON.stringify({ thinking: "deep", tier: "heavy" }));
    expect(contentSessionBody("draft_post", { projectId: "p1" }).user_preferences).toMatchObject({ thinking: "deep", tier: "heavy" });
  });
});

describe("a backend older than the app", () => {
  it("opens the session without the dials when it refuses the field", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply(422, { detail: "Invalid plan_month config: 1 validation error for PlanRequest\nuser_preferences\n  Extra inputs are not permitted" }))
      .mockResolvedValueOnce(reply(200, { session_id: "s1" }));
    vi.stubGlobal("fetch", fetch);
    expect(await createAgentSession("tiktok_studio", { mode: "plan_month", user_preferences: { tier: "heavy" } })).toEqual({ session_id: "s1" });
    expect(bodies(fetch)).toEqual([{ mode: "plan_month", user_preferences: { tier: "heavy" } }, { mode: "plan_month" }]);
  });

  it("opens a canvas session as an insights chat when it does not know the screen", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply(422, { detail: "Invalid insights config: 1 validation error for InsightsRequest\nscreen\n  Extra inputs are not permitted" }))
      .mockResolvedValueOnce(reply(200, { session_id: "s2" }));
    vi.stubGlobal("fetch", fetch);
    expect(await createAgentSession("insights", { prompt: "why did sign-ups fall?", screen: "canvas" })).toEqual({ session_id: "s2" });
    expect(bodies(fetch)).toEqual([{ prompt: "why did sign-ups fall?", screen: "canvas" }, { prompt: "why did sign-ups fall?" }]);
  });

  it("says any other refusal once, as it came", async () => {
    const fetch = vi.fn(async () => reply(422, { detail: "start_date is in the past" }));
    vi.stubGlobal("fetch", fetch);
    await expect(createAgentSession("tiktok_studio", { user_preferences: { tier: "" } })).rejects.toThrow("start_date is in the past");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("where a recording's sound may go, said to the agent", () => {
  const opened = () => {
    const fetch = vi.fn(async () => reply(200, { session_id: "s1" }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  it("opens a session saying her sound stays here, and says nothing when it may go online", async () => {
    let fetch = opened();
    await createAgentSession("insights", { prompt: "cut my talk", screen: "canvas" });
    expect(bodies(fetch)).toEqual([{ prompt: "cut my talk", screen: "canvas" }]);

    saveLocalUse("transcripts", "mac");
    fetch = opened();
    await createAgentSession("insights", { prompt: "cut my talk", screen: "canvas" });
    expect(bodies(fetch)).toEqual([{ prompt: "cut my talk", screen: "canvas", speech_stays_here: true }]);

    // She let a key finish the job, so the promise on the card is no longer made.
    saveLocalFallback("transcripts", true);
    fetch = opened();
    await createAgentSession("insights", { prompt: "cut my talk" });
    expect(bodies(fetch)).toEqual([{ prompt: "cut my talk" }]);
  });

  it("says it again with every message, as it is when the message is sent", async () => {
    const fetch = opened();
    await sendAgentMessage("insights", "s1", { type: "chat", content: "what did I say about pricing?" });
    saveLocalUse("transcripts", "mac");
    await sendAgentMessage("insights", "s1", { type: "chat", content: "and the intro?" });
    saveLocalUse("transcripts", "online");
    await sendAgentMessage("insights", "s1", { type: "chat", content: "read it now" });
    expect(bodies(fetch).map((body) => body.speech_stays_here)).toEqual([false, true, false]);
    expect(bodies(fetch)[1]).toEqual({ type: "chat", content: "and the intro?", speech_stays_here: true });
  });

  it("counts a model that is ready on this computer before any screen recorded her choice", async () => {
    // Set up under a version that did not record the choice, then the chat first.
    const invoke = vi.fn(async (command) =>
      command === "get_shell_info"
        ? { version: "0.12.2", capabilities: { localModels: true } }
        : { supported: true, models: [{ id: "parakeet-v3", job: "transcripts", state: "ready" }] }
    );
    vi.stubGlobal("__TAURI__", { core: { invoke } });
    const fetch = opened();
    await createAgentSession("insights", { prompt: "cut my talk" });
    await sendAgentMessage("insights", "s1", { type: "chat", content: "and the intro?" });
    expect(bodies(fetch).map((body) => body.speech_stays_here)).toEqual([true, true]);
  });

  it("keeps the sound here when this computer cannot say what it holds, unless she said it may go", async () => {
    vi.stubGlobal("__TAURI__", { core: { invoke: vi.fn(async () => { throw new Error("shell gone"); }) } });
    const fetch = opened();
    await sendAgentMessage("insights", "s1", { type: "chat", content: "read my talk" });
    saveLocalFallback("transcripts", true);
    await sendAgentMessage("insights", "s1", { type: "chat", content: "read my talk" });
    expect(bodies(fetch).map((body) => body.speech_stays_here)).toEqual([true, false]);
  });

  it("still opens a session on a backend from before it knew the field", async () => {
    saveLocalUse("transcripts", "mac");
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply(422, { detail: "Invalid insights config: 1 validation error for InsightsRequest\nspeech_stays_here\n  Extra inputs are not permitted" }))
      .mockResolvedValueOnce(reply(200, { session_id: "s3" }));
    vi.stubGlobal("fetch", fetch);
    expect(await createAgentSession("insights", { prompt: "cut my talk" })).toEqual({ session_id: "s3" });
    expect(bodies(fetch)).toEqual([{ prompt: "cut my talk", speech_stays_here: true }, { prompt: "cut my talk" }]);
  });
});
