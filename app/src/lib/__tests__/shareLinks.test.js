import { describe, expect, it } from "vitest";
import { canShare, firstViewHere, rememberShare, sharedFrom, sharedRow, shareUrl, sourcesRead } from "../shareLinks.js";

function store() {
  const kept = new Map();
  return { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
}

describe("a public share link", () => {
  it("is /r/<token> on the app's own origin, and nothing without a token", () => {
    expect(shareUrl("N25frwW8", "https://app.getduct.ai")).toBe("https://app.getduct.ai/r/N25frwW8");
    expect(shareUrl("", "https://app.getduct.ai")).toBe("");
  });

  it("is offered only for a report or app Duct made", () => {
    expect(canShare({ id: "a1", kind: "custom-report" })).toBe(true);
    expect(canShare({ id: "a1", kind: "brief" })).toBe(false);
    expect(canShare({ id: "a1", kind: "file" })).toBe(false);
    // A report still being written has no stored row to copy.
    expect(canShare({ kind: "custom-report" })).toBe(false);
  });

  it("is drawn from a row with no id, so an app in it has no host to call", () => {
    const row = sharedRow({ id: "share-1", title: "Are my ads worth it?", run: { verdict: "Yes." }, meta: { artifact_id: "duct/artifacts/runtime" } });
    expect(row).toEqual({ title: "Are my ads worth it?", kind: "custom-report", structured_json: { verdict: "Yes." }, meta: { artifact_id: "duct/artifacts/runtime" } });
    expect("id" in row).toBe(false);
    expect(sharedRow(null).structured_json).toEqual({});
  });

  it("names the tools a report read, once each, and not the ones it could not read", () => {
    const run = { sources: [{ id: "google_ads", label: "Google Ads", status: "read" }, { id: "stripe", label: "Stripe", status: "read" }, { id: "ga4", label: "GA4", status: "failed" }, { id: "x", label: "Google Ads", status: "read" }, "Search Console"] };
    expect(sourcesRead(run)).toEqual(["Google Ads", "Stripe", "Search Console"]);
    expect(sourcesRead({})).toEqual([]);
  });

  it("counts one view a visit", () => {
    const tab = store();
    expect(firstViewHere("share-1", tab)).toBe(true);
    expect(firstViewHere("share-1", tab)).toBe(false);
    expect(firstViewHere("share-2", tab)).toBe(true);
    expect(firstViewHere("", tab)).toBe(false);
  });

  it("remembers the link that sent someone to the start page, for a month, and names it once", () => {
    const kept = store();
    const day = 24 * 60 * 60 * 1000;
    rememberShare("share-1", { store: kept, now: 0 });
    expect(sharedFrom({ store: kept, now: 29 * day })).toBe("share-1");
    expect(sharedFrom({ store: kept, now: 31 * day })).toBe("");
    expect(sharedFrom({ take: true, store: kept, now: day })).toBe("share-1");
    expect(sharedFrom({ store: kept, now: day })).toBe("");
  });
});
