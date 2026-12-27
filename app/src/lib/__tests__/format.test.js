import { describe, expect, it } from "vitest";
import { formatBytes, formatDateRange, formatDelta, formatElapsed, formatMeasure, formatWindow } from "../format";

describe("formatElapsed", () => {
  it("reads like a clock at every scale", () => {
    expect(formatElapsed(0)).toBe("0s");
    expect(formatElapsed(42)).toBe("42s");
    expect(formatElapsed(65)).toBe("1m 05s");
    expect(formatElapsed(3720)).toBe("1h 02m");
  });

  it("never counts backwards or from nothing", () => {
    expect(formatElapsed(-3)).toBe("0s");
    expect(formatElapsed(undefined)).toBe("0s");
  });
});

describe("a number an agent stored, with its unit", () => {
  it("reads every shape the unit can take", () => {
    expect(formatMeasure(0.112, "%", { locale: "en" })).toBe("11.2%");
    expect(formatMeasure(11.2, "%", { locale: "en" })).toBe("11.2%");
    expect(formatMeasure(2140, "EUR", { locale: "en" })).toBe("€2.1K");
    expect(formatMeasure(1840, "clicks", { locale: "en" })).toBe("1.8K clicks");
    expect(formatMeasure(71, "", { locale: "en" })).toBe("71");
    expect(formatMeasure("n/a", "USD")).toBe("");
  });

  it("signs a change, and says no change plainly", () => {
    expect(formatDelta(0.14, { locale: "en" })).toBe("+14%");
    expect(formatDelta(-0.091, { locale: "en" })).toBe("-9.1%");
    expect(formatDelta(0, { locale: "en" })).toBe("0%");
  });
});

describe("a span of days", () => {
  // The server (Node) and the browser must print the same characters, or
  // React discards the server's HTML as a hydration mismatch.
  it("uses plain spaces around the dash, whatever the ICU", () => {
    const span = formatDateRange(new Date(2026, 9, 27), new Date(2026, 10, 25), { locale: "en" });
    expect(span).toBe("Oct 27 – Nov 25");
    expect(span).not.toMatch(/[\u2009\u202f]/);
  });
});

describe("the days a pull covers", () => {
  const now = new Date(2026, 11, 22);
  const label = (from, to) => formatWindow(from, to, { locale: "en-US", now });

  it("leaves the year off while both ends are in this one", () => {
    expect(label("2026-11-24", "2026-12-21")).toBe("Nov 24 → Dec 21");
    expect(label("2026-11-24")).toBe("Nov 24");
  });

  it("says both years when the window crosses one", () => {
    // A year of Google Ads read "Dec 22 → Dec 21".
    expect(label("2025-12-22", "2026-12-21")).toBe("Dec 22, 2025 → Dec 21, 2026");
  });

  it("says the year once for a window inside an earlier one", () => {
    // Or December against last December is the same label twice.
    expect(label("2025-12-01", "2025-12-28")).toBe("Dec 1 → Dec 28, 2025");
    expect(label("2025-12-01")).toBe("Dec 1, 2025");
  });

  it("is empty with no window", () => {
    expect(label("", "2026-12-21")).toBe("");
    expect(label(undefined)).toBe("");
  });
});

describe("formatBytes", () => {
  it("counts in thousands, as Finder and a download page do", () => {
    // The transcript model: its source lists 660 MB, and so must the card.
    expect(formatBytes(660_162_990, { locale: "en" })).toBe("660.2 MB");
    expect(formatBytes(2_200_000_000, { locale: "en" })).toBe("2.2 GB");
    expect(formatBytes(812_000, { locale: "en" })).toBe("812 kB");
    expect(formatBytes(90, { locale: "en" })).toBe("90B");
    expect(formatBytes(-1)).toBe("");
    // A computer's memory is the exception: 32 GB is how it was sold.
    expect(formatBytes(34_359_738_368, { locale: "en", memory: true })).toBe("32 GB");
  });
});
