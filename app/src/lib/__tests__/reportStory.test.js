import { describe, expect, it } from "vitest";

import { shownBlocks, validate } from "../artifactFormat";
import { chartEmphasis, foldItems, isShortVerdict, sharedSource } from "../reportStory";

describe("a folded list", () => {
  const items = ["a", "b", "c", "d", "e"];

  it("shows the first three and counts the rest", () => {
    expect(foldItems(items, 3)).toEqual({ shown: ["a", "b", "c"], hidden: 2 });
  });

  it("shows everything once opened, when short, or when the layout sets no fold", () => {
    expect(foldItems(items, 3, true)).toEqual({ shown: items, hidden: 0 });
    expect(foldItems(["a", "b", "c"], 3).hidden).toBe(0);
    expect(foldItems(items, undefined)).toEqual({ shown: items, hidden: 0 });
  });
});

describe("a row of numbers from one tool", () => {
  it("names the tool once when every card shares it", () => {
    expect(sharedSource([{ source: "GA4" }, { source: "GA4" }])).toBe("GA4");
  });

  it("keeps it on each card when they differ, one has none, or there is one card", () => {
    expect(sharedSource([{ source: "GA4" }, { source: "Google Ads" }])).toBe("");
    expect(sharedSource([{ source: "GA4" }, {}])).toBe("");
    expect(sharedSource([{ source: "GA4" }])).toBe("");
  });
});

describe("a line that says its point", () => {
  const points = [
    { date: "2026-11-02", value: 2663 },
    { date: "2026-11-16", value: 2644 },
    { date: "2026-11-23", value: 2588 },
    { date: "2026-11-30", value: 2404 },
  ];

  it("places points by their dates, so an uneven series is drawn as it happened", () => {
    expect(chartEmphasis(points).xs).toEqual([0, 0.5, 0.75, 1]);
  });

  it("marks the event between two points and starts the accent at the point before it", () => {
    const { marks, from, highlight, emphasised } = chartEmphasis(points, { highlight: "last", marks: [{ date: "2026-11-28", label: "Tax guide drops" }] });
    expect(marks[0].at).toBeCloseTo(26 / 28, 5);
    expect(from).toBe(2);
    expect(highlight).toBe(3);
    expect(emphasised).toBe(true);
  });

  it("draws an older chart as it was", () => {
    const { highlight, marks, from, emphasised } = chartEmphasis(points, {});
    expect([highlight, marks.length, from, emphasised]).toEqual([-1, 0, -1, false]);
    expect(chartEmphasis(points, { highlight: "2026-11-16" }).highlight).toBe(1);
  });
});

describe("the verdict", () => {
  it("sets a verdict of fifteen words as a headline and a longer one as before", () => {
    expect(isShortVerdict("Half your visitors read the blog, and almost none sign up.")).toBe(true);
    expect(isShortVerdict("word ".repeat(16))).toBe(false);
  });
});

describe("a designed report in the story shape", () => {
  // As the backend derives it (runtime.py's _chart): the app's validator
  // takes a highlight and refuses one that is neither "last" nor a date.
  const schema = {
    type: "object",
    required: ["clicks"],
    additionalProperties: false,
    properties: {
      clicks: {
        type: ["object", "null"],
        required: ["unit", "points"],
        additionalProperties: false,
        properties: {
          unit: { type: "string" },
          points: { type: "array", items: { type: "object", required: ["date", "value"], properties: { date: { type: "string" }, value: { type: "number" } } } },
          highlight: { type: "string", pattern: "^(last|\\d{4}-\\d{2}-\\d{2})$" },
        },
      },
    },
  };

  it("passes the app's validator with the new fields, and fails on a highlight that is not a date", () => {
    const run = { clicks: { unit: "clicks", points: [{ date: "2026-11-23", value: 2588 }], highlight: "last" } };
    expect(validate(schema, run)).toEqual([]);
    expect(validate(schema, { clicks: { ...run.clicks, highlight: "yesterday" } }).length).toBeGreaterThan(0);
    const layout = { components: [{ id: "root", component: "Column", children: ["clicks"] }, { id: "clicks", component: "Chart", when: { "@path": "/clicks/points" } }] };
    expect(shownBlocks(layout, run)).toContain("clicks");
  });
});
