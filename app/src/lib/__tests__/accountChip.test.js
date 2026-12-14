import { describe, expect, it } from "vitest";
import { chipText, matchesAccount, nameCounts } from "../accountChip";

describe("an account chip says each thing once", () => {
  it("drops an id that only repeats the name", () => {
    expect(chipText({ account_id: "sc-domain:getduct.ai", account_name: "getduct.ai" })).toEqual({
      name: "getduct.ai",
      detail: "",
      full: "getduct.ai · sc-domain:getduct.ai",
    });
    // A creator profile is named by its id: shown once, without the kind.
    expect(chipText({ account_id: "sc-creator-profile:twitter.com/5hirish", account_name: "sc-creator-profile:twitter.com/5hirish" }).name).toBe(
      "twitter.com/5hirish",
    );
  });

  it("keeps an id that says something, and both ids when two names match", () => {
    expect(chipText({ account_id: "properties/1", account_name: "getduct.ai" }).detail).toBe("properties/1");
    const twins = [
      { account_id: "sc-domain:getduct.ai", account_name: "getduct.ai" },
      { account_id: "https://getduct.ai/", account_name: "https://getduct.ai/" },
    ];
    expect(nameCounts(twins).get("getduct.ai")).toBe(2);
    expect(chipText(twins[1], { twin: true }).detail).toBe("https://getduct.ai/");
  });
});

describe("finding an account in a long list", () => {
  const property = { account_id: "properties/528408137", account_name: "getduct.ai" };
  const site = { account_id: "sc-domain:getduct.ai", account_name: "" };

  it("matches the name, the id and every word typed, case aside", () => {
    expect(matchesAccount(property, "DUCT")).toBe(true);
    expect(matchesAccount(property, "528408137")).toBe(true);
    expect(matchesAccount(site, "getduct")).toBe(true);
    expect(matchesAccount(property, "duct 5284")).toBe(true);
    expect(matchesAccount(property, "duct lefties")).toBe(false);
  });

  it("lets everything through an empty search", () => {
    expect(matchesAccount(property, "  ")).toBe(true);
  });
});
