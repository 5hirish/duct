import { describe, expect, it } from "vitest";
import { CheckStatus, groupChecks, headlineCode, pagesListed, siteHost, tally } from "../quickCheck";

const check = (id, group, status, facts = {}) => ({ id, group, status, facts });

// The shape `agents/audit/quick_check.py` sends, in its order.
const solo = [
  check("indexable", "found", "pass"),
  check("https", "found", "pass"),
  check("sitemap", "found", "pass", { pages: 48 }),
  check("rendered", "found", "pass", { words: 1240 }),
  check("title", "understood", "pass", { text: "Solo", length: 41 }),
  check("description", "understood", "fail", { length: 0 }),
  check("heading", "understood", "warn", { count: 3 }),
  check("structured", "understood", "warn", { types: [] }),
  check("speed", "fast", "pass", { ms: 320 }),
  check("redirects", "fast", "pass", { hops: 0 }),
  check("share", "shared", "fail"),
  check("alt", "shared", "warn", { images: 14, missing: 6 }),
];

describe("tally", () => {
  it("counts only the checks that answered", () => {
    const waiting = solo.map((c) => (c.id === "sitemap" ? { ...c, status: CheckStatus.PENDING } : c));
    expect(tally(waiting)).toEqual({ pass: 6, warn: 3, fail: 2, answered: 11, total: 12 });
  });
});

describe("groupChecks", () => {
  it("answers the four questions in page order, warnings at half", () => {
    const groups = groupChecks(solo);
    expect(groups.map((g) => g.id)).toEqual(["found", "understood", "fast", "shared"]);
    const understood = groups[1];
    expect(understood).toMatchObject({ pass: 1, total: 4, share: 0.5, tone: "warn" });
    expect(groups[3]).toMatchObject({ pass: 0, total: 2, share: 0.25, tone: "fail" });
    expect(groups[0].tone).toBe("pass");
  });

  it("leaves a question with nothing answered as pending, not failing", () => {
    const waiting = [check("sitemap", "found", "pending"), check("indexable", "found", "pending")];
    expect(groupChecks(waiting)[0]).toMatchObject({ share: null, tone: "pending" });
  });
});

describe("headlineCode", () => {
  it("names the weakest question", () => {
    expect(headlineCode(solo)).toBe("shared");
  });

  it("prefers the earlier question on a tie, because being found comes first", () => {
    const tied = [check("https", "found", "fail"), check("share", "shared", "fail")];
    expect(headlineCode(tied)).toBe("found");
  });

  it("is clean when nothing warned or failed", () => {
    expect(headlineCode(solo.map((c) => ({ ...c, status: "pass" })))).toBe("clean");
  });
});

describe("pagesListed", () => {
  it("reads the sitemap count, null while it is still being read", () => {
    expect(pagesListed(solo)).toBe(48);
    expect(pagesListed([check("sitemap", "found", "pending")])).toBeNull();
    expect(pagesListed([check("sitemap", "found", "warn", { pages: 0 })])).toBe(0);
  });
});

describe("siteHost", () => {
  it("says the address the way people do", () => {
    expect(siteHost("https://www.solobudget.app/")).toBe("solobudget.app");
    expect(siteHost("not a url")).toBe("not a url");
  });
});
