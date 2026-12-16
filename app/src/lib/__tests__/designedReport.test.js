import { describe, expect, it } from "vitest";

import { shownBlocks, validate } from "../artifactFormat";
import fixture from "../__fixtures__/designed-report.json";
import { MAX_PAGE_HEIGHT, RUNTIME_ARTIFACT_ID, canRefresh, designedArtifact, pageHeight } from "../designedReport";

// A report the agent designed, as the backend builds and stores it
// (backend/agents/artifacts/runtime.py writes the fixture, and
// test_designed_reports.py fails when it is stale). The app draws it from
// the layout on the row, so the app's validator must agree with the backend's.
const row = { id: "r1", title: fixture.run.title, meta: fixture.meta, structured_json: fixture.run };

describe("a designed report", () => {
  it("is drawn from the layout and schema on its row", () => {
    const artifact = designedArtifact(row);
    expect(artifact.manifest.id).toBe(RUNTIME_ARTIFACT_ID);
    expect(artifact.blocks).toEqual({});
  });

  it("passes the app's validator exactly as it passed the backend's", () => {
    expect(validate(fixture.meta.schema, fixture.run)).toEqual([]);
  });

  it("is refused when its data breaks the schema the backend derived", () => {
    const broken = { ...fixture.run, spend: { items: [{ label: "Spend", value: 1512 }] } };
    expect(validate(fixture.meta.schema, broken).length).toBeGreaterThan(0);
  });

  it("draws every section it has data for", () => {
    const ids = shownBlocks(fixture.meta.layout, fixture.run);
    for (const s of fixture.sections) expect(ids).toContain(s.id);
  });

  it("offers a refresh only where there is a source to read again", () => {
    const readFrom = (...ids) => ({ structured_json: { sources: ids.map((id) => ({ id, status: "read" })) } });
    expect(canRefresh(row)).toBe(true);
    expect(canRefresh(readFrom("file"))).toBe(false);
    expect(canRefresh(readFrom("file", "web"))).toBe(false);
    expect(canRefresh(readFrom("file", "ga4"))).toBe(true);
    expect(canRefresh({ structured_json: {} })).toBe(true);
  });

  it("is not drawn from a row with no layout", () => {
    expect(designedArtifact({ meta: { artifact_id: RUNTIME_ARTIFACT_ID } })).toBe(null);
  });
});

// A report the agent wrote as a page (backend agents/artifacts/page.py): the
// row carries a manifest of the format's static kind and the page.
const PAGE = `<!doctype html><html><body><main></main><script>addEventListener("message", (e) => { if (e.data.method === "ui/notifications/tool-result") document.querySelector("main").textContent = e.data.params.structuredContent.verdict; });</script></body></html>`;
const pageRow = (page = PAGE, manifest = {}) => ({
  id: "p1",
  title: "Where to start",
  meta: {
    artifact_id: RUNTIME_ARTIFACT_ID,
    layout: null,
    page,
    schema: { type: "object", required: ["verdict"], properties: { verdict: { type: "string" } } },
    manifest: {
      id: RUNTIME_ARTIFACT_ID, version: "1.1.0", title: "Where to start", description: "d", display: ["page"],
      app: { kind: "static", entry: "page.html", data: "data.schema.json" }, ...manifest,
    },
  },
  structured_json: { verdict: "Half your visitors read the blog." },
});

describe("a designed report written as a page", () => {
  it("is a static artifact held to the shipped format's rules, its page its one block", () => {
    const artifact = designedArtifact(pageRow());
    expect(artifact.broken).toBe("");
    expect(artifact.layout).toBe(null);
    expect(artifact.manifest.app.kind).toBe("static");
    expect(artifact.blocks["page.html"]).toBe(PAGE);
  });

  it("is refused when its page reaches outside, or its manifest is not a static app", () => {
    expect(designedArtifact(pageRow(PAGE.replace("<main>", '<img src="https://example.com/x.png"><main>'))).broken).toMatch(/reaches outside/);
    expect(designedArtifact(pageRow(PAGE, { app: { kind: "layout", entry: "page.html", data: "data.schema.json" } })).broken).not.toBe("");
    expect(designedArtifact(pageRow(PAGE, { display: ["anywhere"] })).broken).not.toBe("");
  });

  it("lets a page set its frame's height, up to a ceiling", () => {
    expect(pageHeight(812.4)).toBe(813);
    expect(pageHeight(10 ** 7)).toBe(MAX_PAGE_HEIGHT);
    expect(pageHeight("x")).toBe(1);
  });

  it("walks Tabs children in shownBlocks", () => {
    const layout = {
      components: [
        { id: "root", component: "Column", children: ["views"] },
        { id: "views", component: "Tabs", children: ["views__a", "views__b"], tabs: [{ id: "a", label: "A", child: "views__a" }, { id: "b", label: "B", child: "views__b" }], when: { "@path": "/views" } },
        { id: "views__a", component: "BarList", items: { "@path": "/views/a/items" }, when: { "@path": "/views/a/items" } },
        { id: "views__b", component: "BarList", items: { "@path": "/views/b/items" }, when: { "@path": "/views/b/items" } },
      ],
    };
    const ids = shownBlocks(layout, { views: { a: { items: [{ label: "x", value: 1 }] }, b: { items: [] } } });
    expect(ids).toEqual(["root", "views", "views__a"]);
  });
});
