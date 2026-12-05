import { describe, expect, it } from "vitest";

import { shownBlocks, validate } from "../artifactFormat";
import fixture from "../__fixtures__/designed-report.json";
import { RUNTIME_ARTIFACT_ID, designedArtifact } from "../designedReport";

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

  it("is not drawn from a row with no layout", () => {
    expect(designedArtifact({ meta: { artifact_id: RUNTIME_ARTIFACT_ID } })).toBe(null);
  });
});
