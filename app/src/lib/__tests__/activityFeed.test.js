import { describe, expect, it } from "vitest";
import {
  Action,
  DayBucket,
  EntryKind,
  actorOf,
  agentName,
  boundEntity,
  bucketOf,
  changeSetCounts,
  groupByDay,
  isWaiting,
  quoted,
  stepOf,
  toEntries,
  todayCount,
  versionLabel,
  waitingChangeSets,
} from "../activityFeed.js";

// The sentences below are the backend's own, character for character
// (service/execution/service.py, routes/execution.py, service/artifact_store.py,
// service/mcp_server/common.py, routes/project_connectors.py). The feed reads
// names back out of them, so a change to one of those f-strings shows up here.
const row = (over) => ({
  id: over.id,
  category: "execution",
  action: Action.PROPOSED,
  source: "agent",
  summary: "",
  agent_type: "insights",
  connector_type: "",
  target_type: "",
  target_id: "",
  data: {},
  created_at: "2026-09-15T10:00:00",
  ...over,
});

const NOW = new Date(2026, 8, 15, 12, 0); // Tue 15 Sep 2026, local

describe("reading names out of the backend's summaries", () => {
  it("takes the change set's title from a proposal, approval and apply", () => {
    expect(quoted("Proposed “Track the permission dead end” — 2 change(s) on ga4 · eligible for auto-apply")).toBe(
      "Track the permission dead end",
    );
    expect(quoted("Approved “Add negatives from last week's search terms” — 1 change(s)")).toBe(
      "Add negatives from last week's search terms",
    );
    expect(quoted("Applied “Pause Brand · Legacy until the rebrand ships” — 1 applied, 0 failed")).toBe(
      "Pause Brand · Legacy until the rebrand ships",
    );
  });

  it("takes an artifact's title and its version label", () => {
    expect(quoted("Created artifact “Spend brief · 8–14 Sep 2026” (brief)")).toBe("Spend brief · 8–14 Sep 2026");
    const v2 = "New version v2 of “Signups brief · 8–14 Sep 2026” — Android cohort start added";
    expect(quoted(v2)).toBe("Signups brief · 8–14 Sep 2026");
    expect(versionLabel(v2)).toBe("Android cohort start added");
    expect(versionLabel("New version v3 of “Spend brief”")).toBe("");
  });

  it("names the outside agent by its connection, not the edit", () => {
    const edit = row({ agent_type: "mcp", summary: "Edited pitch through “Claude Code (duct)”" });
    expect(agentName(edit)).toBe("Claude Code (duct)");
    expect(actorOf(edit)).toEqual({ kind: "outside_agent", name: "Claude Code (duct)" });
    expect(agentName(row({ agent_type: "insights", summary: "Proposed “X”" }))).toBe("");
  });

  it("reads the entity a connector was mapped to", () => {
    expect(boundEntity("Mapped clarity to Solo Android for this project")).toBe("Solo Android");
    expect(boundEntity("Removed the project's clarity mapping")).toBe("");
  });

  it("says who did it from the row's source", () => {
    expect(actorOf(row({ source: "user" })).kind).toBe("you");
    expect(actorOf(row({ source: "auto" })).kind).toBe("auto");
    expect(actorOf(row({ source: "agent" })).kind).toBe("duct");
  });
});

describe("folding a change set's transitions into one entry", () => {
  // Newest first, as the API returns them.
  const rows = [
    row({ id: "a3", action: Action.APPLIED, source: "user", target_type: "change_set", target_id: "cs1", created_at: "2026-09-07T10:05:00" }),
    row({ id: "d1", category: "artifact", action: Action.ARTIFACT_CREATED, target_type: "artifact", target_id: "art1", created_at: "2026-09-07T09:00:00" }),
    row({ id: "a2", action: Action.APPROVED, source: "user", target_type: "change_set", target_id: "cs1", created_at: "2026-09-07T10:04:00" }),
    row({ id: "a1", action: Action.PROPOSED, target_type: "change_set", target_id: "cs1", created_at: "2026-09-07T08:00:00" }),
  ];

  it("keeps one entry at the newest step, with the trail oldest first", () => {
    const entries = toEntries(rows);
    expect(entries.map((e) => e.id)).toEqual(["a3", "d1"]);
    expect(entries[0].kind).toBe(EntryKind.CHANGE);
    expect(entries[0].steps.map((s) => stepOf(s))).toEqual(["proposed", "approved", "applied"]);
  });

  it("folds a proposal that arrives on an older page into the entry already shown", () => {
    const firstPage = toEntries(rows.slice(0, 3));
    expect(firstPage[0].steps).toHaveLength(2);
    expect(toEntries(rows)[0].steps).toHaveLength(3);
  });

  it("leaves a Tag Manager publish as its own line, not a step", () => {
    const publish = row({ id: "g1", action: Action.GTM_PUBLISHED, target_type: "change_set", target_id: "cs1" });
    const entries = toEntries([publish, ...rows]);
    expect(entries[0].kind).toBe(EntryKind.PUBLISH);
    expect(entries[1].steps).toHaveLength(3);
  });

  it("knows a change still waiting from one that went through", () => {
    const waiting = toEntries([row({ id: "p", target_type: "change_set", target_id: "cs9" })]);
    expect(isWaiting(waiting[0])).toBe(true);
    expect(isWaiting(toEntries(rows)[0])).toBe(false);
  });
});

describe("scheduled runs", () => {
  const run = (id, outcome, at) =>
    row({ id, category: "schedule", action: Action.SCHEDULE_RUN, source: "auto", target_type: "schedule", target_id: "s1", data: { outcome, job: "content.plan_from_work" }, created_at: at });

  it("folds repeated runs of one schedule, day and outcome", () => {
    const entries = toEntries([
      run("r3", "nothing_new", "2026-09-15T11:00:00"),
      run("r2", "nothing_new", "2026-09-15T10:00:00"),
      run("r1", "proposed", "2026-09-15T09:00:00"),
      run("r0", "nothing_new", "2026-09-14T09:00:00"),
    ]);
    expect(entries.map((e) => [e.id, e.count])).toEqual([["r3", 2], ["r1", 1], ["r0", 1]]);
    expect(entries.every((e) => e.kind === EntryKind.SCHEDULE)).toBe(true);
  });
});

describe("unknown rows", () => {
  it("are kept as plain lines, never dropped", () => {
    const entries = toEntries([row({ id: "x", category: "conversation", action: "conversation.renamed", summary: "Renamed a thread" })]);
    expect(entries[0].kind).toBe(EntryKind.OTHER);
  });

  it("skip a row with no action", () => {
    expect(toEntries([null, { id: "y" }])).toEqual([]);
  });
});

describe("grouping by day", () => {
  it("names today, yesterday, the week by weekday, then months", () => {
    expect(bucketOf("2026-09-15T08:00:00", NOW).bucket).toBe(DayBucket.TODAY);
    expect(bucketOf("2026-09-14T23:30:00", NOW).bucket).toBe(DayBucket.YESTERDAY);
    expect(bucketOf("2026-09-13T09:00:00", NOW).bucket).toBe(DayBucket.WEEKDAY);
    expect(bucketOf("2026-09-09T09:00:00", NOW).bucket).toBe(DayBucket.WEEKDAY);
    expect(bucketOf("2026-09-08T09:00:00", NOW).bucket).toBe(DayBucket.THIS_MONTH);
    expect(bucketOf("2026-08-23T09:00:00", NOW).bucket).toBe(DayBucket.MONTH);
  });

  it("keeps the order and puts every older day of a month in one group", () => {
    const entries = toEntries([
      row({ id: "1", category: "artifact", action: Action.ARTIFACT_CREATED, created_at: "2026-09-15T09:00:00" }),
      row({ id: "2", category: "artifact", action: Action.ARTIFACT_CREATED, created_at: "2026-09-14T09:00:00" }),
      row({ id: "3", category: "artifact", action: Action.ARTIFACT_CREATED, created_at: "2026-09-07T09:00:00" }),
      row({ id: "4", category: "artifact", action: Action.ARTIFACT_CREATED, created_at: "2026-09-04T09:00:00" }),
      row({ id: "5", category: "artifact", action: Action.ARTIFACT_CREATED, created_at: "2026-08-23T09:00:00" }),
    ]);
    const groups = groupByDay(entries, NOW);
    expect(groups.map((g) => [g.bucket, g.entries.map((e) => e.id)])).toEqual([
      [DayBucket.TODAY, ["1"]],
      [DayBucket.YESTERDAY, ["2"]],
      [DayBucket.THIS_MONTH, ["3", "4"]],
      [DayBucket.MONTH, ["5"]],
    ]);
  });

  it("counts today, and says when the count is only a floor", () => {
    const today = toEntries([
      row({ id: "1", category: "artifact", action: Action.ARTIFACT_CREATED, created_at: "2026-09-15T09:00:00" }),
      row({ id: "2", category: "artifact", action: Action.ARTIFACT_CREATED, created_at: "2026-09-15T08:00:00" }),
    ]);
    expect(todayCount(today, { now: NOW })).toEqual({ count: 2, capped: false });
    expect(todayCount(today, { now: NOW, hasOlder: true })).toEqual({ count: 2, capped: true });
  });
});

describe("what waits for a yes", () => {
  const sets = [
    { id: "a", status: "proposed", project_id: "p1", created_at: "2026-09-12T07:02:00Z", auto_apply_eligible: false,
      changes: [{ status: "pending" }, { status: "pending" }, { status: "blocked" }] },
    { id: "b", status: "proposed", project_id: "p1", created_at: "2026-09-13T07:10:00Z", auto_apply_eligible: true, changes: [{}, {}] },
    { id: "c", status: "applied", project_id: "p1", created_at: "2026-09-14T07:10:00Z", changes: [] },
    { id: "d", status: "proposed", project_id: "p2", created_at: "2026-09-14T07:10:00Z", changes: [] },
  ];

  it("lists this project's proposals, newest first", () => {
    expect(waitingChangeSets(sets, "p1").map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("counts the changes and the ones a guardrail held", () => {
    expect(changeSetCounts(sets[0])).toEqual({ total: 3, held: 1, autoEligible: false });
    expect(changeSetCounts(sets[1])).toEqual({ total: 2, held: 0, autoEligible: true });
  });
});
