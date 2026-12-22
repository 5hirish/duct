import { describe, expect, it } from "vitest";
import { handedOverSite, startPath } from "../startUrl.js";

describe("the address handed to /start", () => {
  it("travels in the fragment, where the edge's Google tag cannot read it", () => {
    const url = new URL(startPath("https://acme.com/a?b=1&c=2"), "https://app.getduct.ai");
    expect(url.search).toBe("");
    expect(handedOverSite(url)).toBe("https://acme.com/a?b=1&c=2");
  });

  it("still reads the query older links carry", () => {
    expect(handedOverSite(new URL("https://app.getduct.ai/start?url=acme.com"))).toBe("acme.com");
  });

  it("is empty when nothing was handed over", () => {
    expect(handedOverSite(new URL("https://app.getduct.ai/start#main-content"))).toBe("");
  });
});
