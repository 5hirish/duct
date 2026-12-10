import { describe, expect, it } from "vitest";
import { GROWTH_REPORT } from "../__fixtures__/growthReport.mjs";
import {
  GOALS,
  TEMPLATE_IDS,
  auditSummary,
  canBuild,
  coverFrom,
  pickTemplates,
  sparkPath,
  tileAction,
} from "../homeReports";

const source = (id, status) => ({ id, label: id, kind: "connector", gives: "", status, detail: "" });
const state = (id, { ready = [], missing = [], report = null, generating = false } = {}) => ({
  template: { id, label: id, description: "", sources: [...ready, ...missing] },
  sources: [...ready.map((s) => source(s, "ready")), ...missing.map((s) => source(s, "not_connected"))],
  report,
  generating,
});

describe("pickTemplates", () => {
  it("shows the goal's own two first when nothing is connected", () => {
    expect(pickTemplates("Qualified leads", {})).toEqual(["seo", "growth_overview"]);
    expect(pickTemplates("Weekly active users", {})).toEqual(["product", "growth_overview"]);
  });

  it("falls back to growth overview and search with no goal, or one it does not know", () => {
    expect(pickTemplates("", {})).toEqual(["growth_overview", "seo"]);
    expect(pickTemplates("Custom", {})).toEqual(["growth_overview", "seo"]);
  });

  it("puts a report the project can build ahead of one it cannot", () => {
    const states = {
      product: state("product", { missing: ["posthog"] }),
      growth_overview: state("growth_overview", { ready: ["gsc"] }),
      seo: state("seo", { ready: ["gsc"] }),
    };
    expect(pickTemplates("Weekly active users", states)).toEqual(["growth_overview", "seo"]);
  });

  it("keeps a report that is already written, whatever is connected now", () => {
    const states = { product: state("product", { missing: ["posthog"], report: { artifact_id: "a1" } }) };
    expect(pickTemplates("Weekly active users", states)[0]).toBe("product");
  });

  it("offers only goals it has templates for, and only templates that exist", () => {
    expect(GOALS).not.toContain("Custom");
    for (const goal of GOALS) {
      for (const id of pickTemplates(goal, {})) expect(TEMPLATE_IDS).toContain(id);
    }
  });
});

describe("tileAction", () => {
  it("opens a written report, even while a newer one is being written", () => {
    expect(tileAction(state("seo", { report: { artifact_id: "a1" }, generating: true }))).toEqual({ code: "open", artifactId: "a1" });
  });

  it("says it is writing when a run has no report yet", () => {
    expect(tileAction(state("seo", { ready: ["gsc"], generating: true }))).toEqual({ code: "writing" });
  });

  it("offers to build once one source is ready", () => {
    expect(tileAction(state("seo", { ready: ["ga4"], missing: ["gsc"] })).code).toBe("build");
  });

  it("asks for the template's first source that is not ready", () => {
    expect(tileAction(state("seo", { missing: ["gsc", "openseo", "ga4"] }))).toEqual({ code: "connect", connect: "gsc" });
  });

  it("claims nothing when the template did not answer", () => {
    expect(tileAction(undefined)).toEqual({ code: "unknown" });
    expect(canBuild(undefined)).toBe(false);
  });
});

describe("coverFrom", () => {
  it("draws the first series under the first headline number", () => {
    const cover = coverFrom(GROWTH_REPORT);
    expect(cover.value).toBe("4,210");
    expect(cover.label).toBe("Organic clicks");
    expect(cover.tone).toBe("good");
    expect(cover.values.length).toBe(30);
  });

  it("shows a number alone when there is no series, and nothing when there is neither", () => {
    const kpiOnly = { blocks: [{ block_type: "kpi_strip", kpis: [{ label: "Signups", value: "61", tone: "neutral" }] }] };
    expect(coverFrom(kpiOnly)).toMatchObject({ value: "61", values: [] });
    expect(coverFrom({ blocks: [{ block_type: "table", rows: [] }] })).toBeNull();
    expect(coverFrom(null)).toBeNull();
  });

  it("reads a run of an artifact, whose headline and series are named fields", () => {
    const run = {
      headline: [{ label: "Organic clicks", value: "4,210", delta: "+34% vs 1 to 30 Sep", tone: "good" }],
      clicks: { unit: "clicks", points: [{ date: "2026-10-01", value: 96 }, { date: "2026-10-02", value: 104 }] },
    };
    expect(coverFrom(run)).toEqual({ value: "4,210", label: "Organic clicks", delta: "+34% vs 1 to 30 Sep", tone: "good", values: [96, 104] });
    expect(coverFrom({ headline: [{ label: "Organic clicks", value: "12" }], clicks: null })).toMatchObject({ value: "12", values: [] });
    expect(coverFrom({ headline: [] })).toBeNull();
  });

  it("finds any growth artifact's series, whatever the part is called", () => {
    const run = { headline: [{ label: "Sessions", value: "10,190", tone: "good" }], channels: { items: [] }, traffic: { points: [{ date: "2026-10-01", value: 312 }, { date: "2026-10-02", value: 298 }] } };
    expect(coverFrom(run)).toMatchObject({ value: "10,190", label: "Sessions", values: [312, 298] });
    expect(coverFrom({ headline: [{ label: "Signups", value: "61" }], events: { points: [{ date: "2026-10-01", value: 2 }, { date: "2026-10-02", value: 3 }] } }).values).toEqual([2, 3]);
  });

  it("reads numbers written as text", () => {
    const series = { block_type: "time_series", y_field: "v", rows: [{ v: "1,200" }, { v: "1,350" }, { v: "n/a" }] };
    expect(coverFrom({ blocks: [series] }).values).toEqual([1200, 1350]);
  });
});

describe("auditSummary", () => {
  it("reads the score and the findings from the stored report's metadata", () => {
    expect(auditSummary({ id: "r1", created_at: "2026-11-30T10:00:00Z", meta: { overall_score: 61.6, findings: 9 } })).toEqual({ artifactId: "r1", score: 62, findings: 9, createdAt: "2026-11-30T10:00:00Z" });
  });

  it("keeps a freehand report that has no score", () => {
    expect(auditSummary({ id: "r1", meta: { report_mode: "freehand" } })).toEqual({ artifactId: "r1", score: null, findings: null, createdAt: "" });
    expect(auditSummary(null)).toBeNull();
  });
});

describe("sparkPath", () => {
  it("draws nothing for fewer than two points, and a flat line for equal ones", () => {
    expect(sparkPath([5])).toBe("");
    expect(sparkPath([3, 3])).toBe("M0.0 66.0 L300.0 66.0");
  });
});
