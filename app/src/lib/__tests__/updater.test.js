import { describe, expect, it } from "vitest";
import { unverifiedMacos } from "../updater.js";

const oldMac = { mac: true, recentWebKit: false };

describe("an update this Mac might not open", () => {
  it("asks where an older shell offers a release that raised the minimum", () => {
    expect(unverifiedMacos({ version: "0.10.0" }, oldMac)).toBe(13);
    expect(unverifiedMacos({ version: "0.11.2" }, oldMac)).toBe(13);
    expect(unverifiedMacos({ version: "1.0.0" }, oldMac)).toBe(13);
  });

  it("has nothing to ask before the release that raised it", () => {
    expect(unverifiedMacos({ version: "0.9.0" }, oldMac)).toBeNull();
    expect(unverifiedMacos({ version: "0.8.1" }, oldMac)).toBeNull();
  });

  it("does not ask a Mac that shows it is new enough, or a shell that checked", () => {
    expect(unverifiedMacos({ version: "0.10.0" }, { mac: true, recentWebKit: true })).toBeNull();
    expect(unverifiedMacos({ version: "0.10.0", checked_macos: true }, oldMac)).toBeNull();
  });

  it("does not ask on Windows or Linux, or with no update", () => {
    expect(unverifiedMacos({ version: "0.10.0" }, { mac: false, recentWebKit: false })).toBeNull();
    expect(unverifiedMacos(null, oldMac)).toBeNull();
  });
});
