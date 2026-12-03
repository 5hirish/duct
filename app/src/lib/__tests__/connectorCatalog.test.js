import { describe, expect, it } from "vitest";
import {
  ALL,
  CATEGORY_PREVIEW,
  Category,
  ConnectionStatus,
  GROUP_ABOVE,
  Origin,
  View,
  arrangeCatalog,
  facetCounts,
  filterCatalog,
  isBrowsing,
  connectedSummary,
  normalize,
} from "../connectorCatalog";
import { STARTERS, catalogScenario, randomCatalog } from "../__fixtures__/connectorCatalogs.mjs";

const LABELS = { advertising: "Advertising", search: "Search & SEO", product: "Product" };
const labelOf = (cat) => LABELS[cat] || "";

describe("search", () => {
  const today = catalogScenario("today");

  it("puts a title that starts with the query first", () => {
    const hits = filterCatalog(today, { query: "goo" }, { labelOf });
    expect(hits[0].title.startsWith("Google")).toBe(true);
    expect(hits.every((e) => /google/i.test(e.title))).toBe(true);
  });

  it("finds by the category's name, so 'advertising' lists the ads", () => {
    const hits = filterCatalog(today, { query: "advertising" }, { labelOf });
    expect(hits.map((e) => e.id).sort()).toEqual(["apple_ads", "google_ads", "meta_ads", "openai_ads"]);
  });

  it("needs every word, wherever each is", () => {
    expect(filterCatalog(today, { query: "stripe refunds" })).toHaveLength(1);
    expect(filterCatalog(today, { query: "stripe zebra" })).toHaveLength(0);
  });

  it("ignores case and accents", () => {
    expect(normalize("Analítica  ")).toBe("analitica");
    const foreign = catalogScenario("long-and-foreign");
    expect(filterCatalog(foreign, { query: "suchanfragen" }).map((e) => e.id)).toEqual(["gsc"]);
  });
});

describe("filters", () => {
  const today = catalogScenario("today");

  it("Connected takes the ones needing attention too", () => {
    const entries = [...today, { ...today[0], id: "x", status: ConnectionStatus.ATTENTION }];
    const hits = filterCatalog(entries, { status: ConnectionStatus.CONNECTED });
    expect(hits.map((e) => e.id).sort()).toEqual(["ga4", "gsc", "x"]);
  });

  it("counts each facet with the others applied but not its own", () => {
    const counts = facetCounts(today, { category: Category.ADVERTISING, origin: Origin.DUCT });
    // The category counts ignore the category chosen, so every chip says what it would give.
    expect(counts.category[Category.SEARCH]).toBe(1);
    expect(counts.category[ALL]).toBe(13);
    // The origin counts keep the category: four ads, all Duct's.
    expect(counts.origin[Origin.DUCT]).toBe(4);
    expect(counts.origin[Origin.VENDOR] || 0).toBe(0);
  });

  it("browses when nothing is typed or chosen", () => {
    expect(isBrowsing({})).toBe(true);
    expect(isBrowsing({ query: "  " })).toBe(true);
    expect(isBrowsing({ query: "a" })).toBe(false);
    expect(isBrowsing({ category: Category.REVENUE })).toBe(false);
  });
});

describe("arrangement", () => {
  it("opens on what is yours, then one grid of what can be added", () => {
    const out = arrangeCatalog(catalogScenario("today"), {}, { featured: STARTERS });
    expect(out.mode).toBe("browse");
    expect(out.yours.map((e) => e.id).sort()).toEqual(["ga4", "gsc"]);
    // Once anything is connected the starters are tiles like the rest.
    expect(out.featured).toHaveLength(0);
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0].items.some((e) => e.status !== ConnectionStatus.AVAILABLE)).toBe(false);
    expect(out.groups[0].items.some((e) => e.id === "stripe")).toBe(true);
  });

  it("on the first day lifts the starters out, and nothing is yours yet", () => {
    const out = arrangeCatalog(catalogScenario("first-day"), {}, { featured: STARTERS });
    expect(out.yours).toHaveLength(0);
    expect(out.featured.map((e) => e.id)).toEqual(STARTERS.filter((id) => catalogScenario("first-day").some((e) => e.id === id)));
    expect(out.groups[0].items.some((e) => STARTERS.includes(e.id))).toBe(false);
  });

  it("puts what needs attention first among yours", () => {
    const out = arrangeCatalog(catalogScenario("hundreds"), {}, { featured: STARTERS });
    expect(out.yours.length).toBeGreaterThan(0);
    expect(out.yours[0].status).toBe(ConnectionStatus.ATTENTION);
    expect(out.yours.every((e) => e.status !== ConnectionStatus.AVAILABLE)).toBe(true);
  });

  it("narrows the whole page to a view: what needs attention, or the MCP servers", () => {
    const entries = catalogScenario("hundreds");
    const attention = arrangeCatalog(entries, { view: View.ATTENTION }, { featured: STARTERS });
    expect(attention.mode).toBe("browse");
    expect(attention.featured).toHaveLength(0);
    const shown = [...attention.yours, ...attention.groups.flatMap((g) => g.items)];
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((e) => e.status === ConnectionStatus.ATTENTION)).toBe(true);
    const mcp = arrangeCatalog(entries, { view: View.MCP }, { featured: STARTERS });
    expect([...mcp.yours, ...mcp.groups.flatMap((g) => g.items)].every((e) => e.origin !== Origin.DUCT)).toBe(true);
    // Folders are not catalogue entries: the view holds none of them.
    const folders = arrangeCatalog(entries, { view: View.FOLDERS });
    expect(folders.yours).toHaveLength(0);
    expect(folders.groups).toHaveLength(0);
  });

  it("counts each view, so a pill is offered only when it would show something", () => {
    const counts = facetCounts(catalogScenario("hundreds"), {});
    expect(counts.view[View.ATTENTION]).toBe(filterCatalog(catalogScenario("hundreds"), { view: View.ATTENTION }).length);
    expect(counts.view[View.MCP]).toBe(filterCatalog(catalogScenario("hundreds"), { view: View.MCP }).length);
    expect(facetCounts(catalogScenario("first-day"), {}).view[View.ATTENTION]).toBe(0);
  });

  it("counts what is connected and what needs the person, for the header", () => {
    const entries = [...catalogScenario("today"), { ...catalogScenario("today")[0], id: "x", status: ConnectionStatus.ATTENTION }];
    expect(connectedSummary(entries)).toEqual({ connected: 3, attention: 1 });
    expect(connectedSummary(catalogScenario("first-day"))).toEqual({ connected: 0, attention: 0 });
  });

  it("two hundred become bounded sections, one per category, in order", () => {
    const out = arrangeCatalog(catalogScenario("hundreds"), {}, { featured: STARTERS });
    expect(out.groups.length).toBeGreaterThan(1);
    for (const g of out.groups) expect(g.items.length).toBeLessThanOrEqual(CATEGORY_PREVIEW);
    expect(out.groups.some((g) => g.more > 0)).toBe(true);
  });

  it("over any catalogue, shows every entry exactly once", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const entries = randomCatalog(seed);
      const out = arrangeCatalog(entries, {}, { featured: STARTERS });
      const shown = [...out.yours, ...out.featured, ...out.groups.flatMap((g) => g.items)].map((e) => e.id);
      const hidden = out.groups.reduce((n, g) => n + g.more, 0);
      expect(new Set(shown).size).toBe(shown.length);
      expect(shown.length + hidden).toBe(entries.length);
      const browsable = entries.length - out.yours.length - out.featured.length;
      expect(out.groups.length > 1).toBe(browsable > GROUP_ABOVE);
      for (const g of out.groups) expect(g.items.length).toBeLessThanOrEqual(browsable > GROUP_ABOVE ? CATEGORY_PREVIEW : GROUP_ABOVE);
      if (out.yours.length) expect(out.featured).toHaveLength(0);
    }
  });

  it("over any catalogue, the counts agree with what each choice would show", () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const entries = randomCatalog(seed);
      const counts = facetCounts(entries, {});
      for (const [cat, n] of Object.entries(counts.category)) {
        if (cat === ALL) continue;
        expect(filterCatalog(entries, { category: cat })).toHaveLength(n);
      }
      for (const status of Object.values(ConnectionStatus)) {
        expect(filterCatalog(entries, { status })).toHaveLength(counts.status[status]);
      }
    }
  });
});
