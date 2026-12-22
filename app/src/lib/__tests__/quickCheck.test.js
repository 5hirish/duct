import { describe, expect, it } from "vitest";
import { CheckStatus, groupChecks, headlineCode, linkFacts, pagesListed, siteHost, tally, topFixes } from "../quickCheck";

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

  it("raises no alarm for warnings alone: a description one character long is not unreadable", () => {
    const oneOver = solo.map((c) =>
      c.id === "description"
        ? check("description", "understood", "warn", { length: 156, bound: "long" })
        : { ...c, status: "pass" },
    );
    expect(headlineCode(oneOver)).toBe("minor");
  });

  it("names the question that failed, not a weaker one that only warned", () => {
    const mixed = [
      check("speed", "fast", "warn"),
      check("redirects", "fast", "warn"),
      check("title", "understood", "fail"),
      check("description", "understood", "pass"),
      check("heading", "understood", "pass"),
      check("structured", "understood", "pass"),
    ];
    expect(headlineCode(mixed)).toBe("understood");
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

describe("topFixes", () => {
  it("lists failures before warnings, each in the page's order", () => {
    expect(topFixes(solo).map((c) => c.id)).toEqual(["description", "share", "heading"]);
  });

  it("leaves out checks that passed or have not answered", () => {
    const waiting = solo.map((c) => (c.id === "share" ? { ...c, status: CheckStatus.PENDING } : c));
    expect(topFixes(waiting, 10).map((c) => c.id)).toEqual(["description", "heading", "structured", "alt"]);
  });

  it("is empty for a clean site", () => {
    expect(topFixes(solo.map((c) => ({ ...c, status: CheckStatus.PASS })))).toEqual([]);
  });
});

describe("linkFacts", () => {
  it("offers the share card's sentence when the page has no description", () => {
    const facts = linkFacts(solo, { description: " Track income and set aside tax. " });
    expect(facts.description.missing).toBe(true);
    expect(facts.ownLine).toBe("Track income and set aside tax.");
    expect(facts.title).toMatchObject({ text: "Solo", status: CheckStatus.PASS, length: 41 });
  });

  it("offers nothing when no sentence was written anywhere", () => {
    expect(linkFacts(solo, {}).ownLine).toBe("");
  });

  it("shows a description that exists and never offers a second one", () => {
    const written = solo.map((c) =>
      c.id === "description" ? check("description", "understood", "warn", { text: "Budgeting.", length: 10, bound: "short" }) : c,
    );
    const facts = linkFacts(written, { description: "Budgeting." });
    expect(facts.description).toMatchObject({ text: "Budgeting.", missing: false, bound: "short" });
    expect(facts.ownLine).toBe("");
  });

  it("falls back to the site's title while the title check is missing", () => {
    expect(linkFacts([], { title: "Solo" }).title.text).toBe("Solo");
  });
});
