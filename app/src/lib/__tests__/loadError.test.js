import { describe, expect, it } from "vitest";
import { LoadError, canRetry, loadError } from "../loadError.js";

describe("why a load failed", () => {
  it("says offline before anything else", () => {
    expect(loadError({ status: 404 }, false)).toBe(LoadError.OFFLINE);
  });
  it.each([
    [404, LoadError.GONE],
    [410, LoadError.GONE],
    [401, LoadError.NO_ACCESS],
    [403, LoadError.NO_ACCESS],
    [500, LoadError.FAILED],
    [undefined, LoadError.UNREACHABLE],
  ])("reads status %s", (status, code) => {
    expect(loadError({ status }, true)).toBe(code);
  });
  it("tells a missing file from a deleted record", () => {
    expect(loadError({ status: 404, reason: "content_missing" }, true)).toBe(LoadError.MISSING);
    expect(loadError({ status: 404 }, true)).toBe(LoadError.GONE);
    expect(canRetry(LoadError.MISSING)).toBe(false);
  });
  it("offers another try only when one could help", () => {
    expect(canRetry(LoadError.OFFLINE)).toBe(true);
    expect(canRetry(LoadError.GONE)).toBe(false);
    expect(canRetry(LoadError.NO_ACCESS)).toBe(false);
  });
});
