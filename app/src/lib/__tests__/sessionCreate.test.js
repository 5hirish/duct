import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentSession } from "../api";
import { contentSessionBody } from "../contentApi";
import { PREFS_KEY } from "../userPreferences";

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const bodies = (fetch) => fetch.mock.calls.map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  const stored = new Map();
  vi.stubGlobal("localStorage", { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) });
  vi.stubGlobal("window", globalThis);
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
