import { describe, expect, it } from "vitest";
import { allReversible, cardChange, changeTitle, changeVisual, heldReasons, isApprovable, isHeld } from "../changeSets";

const i18n = { _: (d) => d.message ?? d.id ?? d };

// Rows as routes/execution.py serialises them; diffs as the executors write them.
const row = (over) => ({ id: "c1", op_type: "google_ads.pause_campaign", summary: "", status: "proposed", preview: {}, ...over });

describe("changeVisual", () => {
  it("reads a status change from the diff", () => {
    const c = cardChange(row({ preview: { diff: "Campaign 1834: ENABLED → PAUSED" } }));
    expect(changeVisual(c)).toEqual({ kind: "diff", before: { code: "enabled" }, after: { code: "paused" } });
  });

  it("keeps the name in a status diff out of the values", () => {
    const c = cardChange(row({ op_type: "google_ads.set_ad_group_status", preview: { diff: "Ad group 7 (Brand: exact): PAUSED → ENABLED" } }));
    expect(changeVisual(c)).toEqual({ kind: "diff", before: { code: "paused" }, after: { code: "enabled" } });
  });

  it("reads a daily budget as amounts", () => {
    const c = cardChange(row({ op_type: "google_ads.set_campaign_budget", preview: { diff: "Campaign 9 (Brand) daily budget: 40 → 60" } }));
    expect(changeVisual(c)).toEqual({ kind: "diff", before: { amount: 40, per: "day" }, after: { amount: 60, per: "day" } });
  });

  it("passes a described bidding strategy through as words", () => {
    const c = cardChange(row({ op_type: "google_ads.set_campaign_bidding", preview: { diff: "Campaign 9 (Brand) bidding: Maximize conversions → Target CPA 12" } }));
    expect(changeVisual(c).after).toEqual({ text: "Target CPA 12" });
  });

  it("shows the first keywords and counts the rest, from the payload", () => {
    const keywords = ["free", "jobs", "login", "salary", "course"].map((text) => ({ text, match_type: "PHRASE" }));
    const c = cardChange(row({ op_type: "google_ads.add_negative_keywords", payload: { keywords } }));
    expect(changeVisual(c)).toEqual({ kind: "terms", terms: ["free", "jobs", "login"], more: 2 });
  });

  it("falls back to the diff's list for keywords", () => {
    const c = cardChange(row({ op_type: "google_ads.add_keywords", preview: { diff: "Add 2 keyword(s) to ad group 4: [EXACT] crm, [PHRASE] crm for teams" } }));
    expect(changeVisual(c)).toEqual({ kind: "terms", terms: ["crm", "crm for teams"], more: 0 });
  });

  it("draws a key event as a flag", () => {
    expect(changeVisual(cardChange(row({ op_type: "ga4.create_key_event" })))).toEqual({
      kind: "diff",
      before: { code: "not_key_event" },
      after: { code: "key_event" },
    });
  });

  it("has no picture for a diff without a before and after", () => {
    const c = cardChange(row({ op_type: "ga4.create_audience", preview: { diff: "Create audience 'Buyers' on property 1 (membership 30d, 2 filter clause(s))" } }));
    expect(changeVisual(c)).toBeNull();
  });
});

describe("held changes", () => {
  it("a failed preview is held and not approvable", () => {
    const c = cardChange(row({ preview: { error: "change.target.property_id is required" } }));
    expect(isHeld(c)).toBe(true);
    expect(isApprovable(c)).toBe(false);
  });

  it("says a failed preview plainly, and in full when asked", () => {
    const c = cardChange(row({ preview: { error: "boom" } }));
    expect(heldReasons(c, i18n, { plain: true })).toEqual(["Duct couldn’t check this change against your account."]);
    expect(heldReasons(c, i18n)).toEqual(["Preview failed: boom"]);
  });

  it("names the guardrail and a missing permission", () => {
    const c = cardChange(row({ status: "blocked", guardrail_violations: ["Max 25% budget increase"], scope_violations: ["adwords"] }));
    expect(heldReasons(c, i18n, { plain: true })).toEqual([
      "Stopped by your guardrail: “Max 25% budget increase”",
      "Duct needs more access to this account before it can make this change.",
    ]);
  });
});

describe("allReversible", () => {
  const ops = {
    "google_ads.pause_campaign": { supports_rollback: true },
    "ga4.archive_audience": { supports_rollback: true },
  };
  it("promises an undo only when every change has one", () => {
    expect(allReversible([cardChange(row())], ops)).toBe(true);
    expect(allReversible([cardChange(row({ op_type: "ga4.archive_audience" }))], ops)).toBe(false);
    expect(allReversible([cardChange(row({ op_type: "unknown.op" }))], ops)).toBe(false);
    expect(allReversible([], ops)).toBe(false);
  });
});

it("titles a change by the agent's line before the diff", () => {
  expect(changeTitle(cardChange(row({ summary: "Pause PMax", preview: { diff: "Campaign 1: ENABLED → PAUSED" } })))).toBe("Pause PMax");
  expect(changeTitle(cardChange(row()))).toBe("pause campaign");
});
