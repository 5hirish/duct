import { describe, expect, it } from "vitest";
import { ARTIFACTS } from "../../artifacts/index.gen";
import { validate } from "../artifactFormat";
import { GROWTH_REPORT } from "../__fixtures__/growthReport.mjs";
import { TEMPLATE_ARTIFACT, runFromLegacyReport } from "../legacyGrowthReport";

// Every growth report stored before #646 must still open (the issue's "done
// means"), now through the template's artifact. These hold the adapter to
// that: what it returns always fits the artifact's own schema, it carries
// what the old report had, and it invents nothing.

const fits = ({ artifactId, run }) => validate(ARTIFACTS[artifactId].schema, run);

describe("a growth report stored in the old shape", () => {
  it("becomes a run of its template's artifact, which fits that artifact's schema", () => {
    for (const [template, artifactId] of Object.entries(TEMPLATE_ARTIFACT)) {
      const out = runFromLegacyReport(GROWTH_REPORT, template);
      expect(out.artifactId, template).toBe(artifactId);
      expect(fits(out), template).toEqual([]);
    }
  });

  it("is a Growth overview when it names no template, as the first reports did not", () => {
    expect(runFromLegacyReport(GROWTH_REPORT, undefined).artifactId).toBe("duct/artifacts/growth-overview");
    expect(runFromLegacyReport(GROWTH_REPORT, "weather").artifactId).toBe("duct/artifacts/growth-overview");
  });

  it("carries the words, the numbers and the gaps the report had", () => {
    const { run } = runFromLegacyReport(GROWTH_REPORT, "growth_overview");
    expect(run.verdict).toBe(GROWTH_REPORT.verdict);
    expect(run.window).toEqual({ from: "2026-10-01", to: "2026-10-30" });
    expect(run.headline.map((k) => k.value)).toEqual(["4,210", "9,860", "61", "31,400"]);
    expect(run.traffic.points).toHaveLength(30);
    expect(run.channels.items[0]).toEqual({ label: "Organic Search", value: 4320 });
    expect(run.search.rows[0]).toMatchObject({ item: "agentic workflow", clicks: 612, ctr: 0.041 });
    expect(run.signals).toHaveLength(3);
    expect(run.actions).toHaveLength(3);
    expect(run.could_not_check).toEqual(GROWTH_REPORT.could_not_check);
    expect(run.connected).toEqual(["gsc", "ga4", "publishers"]);
  });

  it("invents nothing: a change it was never told is not written", () => {
    const { run } = runFromLegacyReport(GROWTH_REPORT, "seo");
    expect(run.queries.rows[0].previous).toBeUndefined();
    expect(run.rankings).toBeNull();
    expect(runFromLegacyReport(GROWTH_REPORT, "product").run.funnel).toBeNull();
  });

  it("drops a part that cannot be read whole, rather than drawing it wrong", () => {
    const broken = { ...GROWTH_REPORT, blocks: GROWTH_REPORT.blocks.map((b) => (b.block_id === "traffic" ? { ...b, rows: [{ date: "yesterday", clicks: "lots" }] } : b)) };
    const out = runFromLegacyReport(broken, "growth_overview");
    expect(out.run.traffic).toBeNull();
    expect(fits(out)).toEqual([]);
  });

  it("returns nothing when the core cannot be read, so the caller says so", () => {
    expect(runFromLegacyReport({ ...GROWTH_REPORT, blocks: [] }, "seo")).toBeNull();
    expect(runFromLegacyReport({ ...GROWTH_REPORT, date_from: "" }, "seo")).toBeNull();
    expect(runFromLegacyReport(null, "seo")).toBeNull();
  });
});
