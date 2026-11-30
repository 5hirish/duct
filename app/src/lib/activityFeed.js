/**
 * The Activity page's reading of the audit trail: the raw rows of
 * `/api/user/activity` as the entries the page draws. Codes and facts only;
 * the words live in `components/activity`, so they translate with the rest
 * of the interface.
 *
 * Three things happen here that the feed used to leave to the reader:
 *
 * - **A change is one entry, not three.** The log writes a row per lifecycle
 *   transition (proposed, approved, applied, rolled back), which is right for
 *   an audit table and wrong for a person: the old page showed "Proposed X",
 *   "Approved X", "Applied X" as three unrelated lines. The transitions of one
 *   change set fold into the entry for its latest step, carrying the earlier
 *   ones as its trail.
 * - **Repeated scheduled runs are one entry per schedule, day and outcome.**
 *   A daily job would otherwise bury everything else under "checked, nothing
 *   new".
 * - **Entries are grouped by day**, and the buckets are computed here so the
 *   component never does calendar arithmetic.
 *
 * The backend writes no title field: the change set's and the artifact's
 * names are inside `summary`, between curly quotes (service/execution/service.py,
 * service/artifact_store.py). `quoted()` reads them back, and the tests hold
 * the exact sentence shapes those files write.
 */

import { dayKey, toDate } from "./format.js";

export const Category = Object.freeze({
  EXECUTION: "execution",
  ARTIFACT: "artifact",
  PROJECT: "project",
  CONNECTOR: "connector",
  SCHEDULE: "schedule",
  CONTENT: "content",
});

/** The backend's dotted action names (`activity_logs.action`). */
export const Action = Object.freeze({
  PROPOSED: "change_set.proposed",
  APPROVED: "change_set.approved",
  REJECTED: "change_set.rejected",
  APPLIED: "change_set.applied",
  AUTO_APPLIED: "change_set.auto_applied",
  PARTIALLY_APPLIED: "change_set.partially_applied",
  FAILED: "change_set.failed",
  ROLLBACK_REQUESTED: "change_set.rollback_requested",
  ROLLED_BACK: "change_set.rolled_back",
  ROLLBACK_PARTIAL: "change_set.rollback_partial",
  GTM_PUBLISHED: "gtm.published",
  ARTIFACT_CREATED: "artifact.created",
  ARTIFACT_VERSION: "artifact.version_added",
  PROJECT_EDITED: "project.edited",
  PROJECT_EDIT_UNDONE: "project.edit_undone",
  PROJECT_DRAFTED: "project.drafted",
  PROJECT_CREATED: "project.created",
  CONNECTOR_BOUND: "project_connector.bound",
  CONNECTOR_UNBOUND: "project_connector.unbound",
  SCHEDULE_RUN: "run",
  POST_FAILED: "content_post.failed",
});

/** What an entry is, which decides its mark and its sentence. */
export const EntryKind = Object.freeze({
  CHANGE: "change",
  PUBLISH: "publish",
  DOCUMENT: "document",
  PROJECT_EDIT: "project_edit",
  PROJECT_UNDO: "project_undo",
  PROJECT_DRAFT: "project_draft",
  CONNECTOR: "connector",
  SCHEDULE: "schedule",
  POST_FAILED: "post_failed",
  OTHER: "other",
});

/** The filters the page offers, as the backend's `category` values. */
export const FILTERS = Object.freeze([
  { id: "all", category: "" },
  { id: "changes", category: Category.EXECUTION },
  { id: "documents", category: Category.ARTIFACT },
]);

export const Source = Object.freeze({ USER: "user", AGENT: "agent", AUTO: "auto" });

/** Outside agents write through the MCP server (service/mcp_server/common.py). */
const MCP_AGENT = "mcp";

/** Which day bucket an entry falls in, newest first. */
export const DayBucket = Object.freeze({
  TODAY: "today",
  YESTERDAY: "yesterday",
  // Two to six days back: named by weekday, which is how people recall a week.
  WEEKDAY: "weekday",
  // Older, same month as today: "Earlier in September".
  THIS_MONTH: "this_month",
  // Older than that: one group per month.
  MONTH: "month",
});

const CHANGE_PREFIX = "change_set.";

/** Every quoted span in a summary, in order: `Proposed “X” …` → ["X"]. */
export function quotedAll(summary) {
  return [...String(summary || "").matchAll(/“([^”]*)”/g)].map((m) => m[1]);
}

/** The first quoted span: the change set's or the artifact's name. */
export function quoted(summary) {
  return quotedAll(summary)[0] || "";
}

/** The version label an artifact row carries after its title: `… — Android cohort start added`. */
export function versionLabel(summary) {
  const m = String(summary || "").match(/” — (.+)$/);
  return m ? m[1].trim() : "";
}

/** The name of the outside agent's connection, the last quoted span of an MCP row. */
export function agentName(row) {
  if (row?.agent_type !== MCP_AGENT) return "";
  const all = quotedAll(row.summary);
  return all[all.length - 1] || "";
}

/** `Mapped clarity to Solo Android for this project` → `Solo Android`. */
export function boundEntity(summary) {
  const m = String(summary || "").match(/^Mapped \S+ to (.+) for this project$/);
  return m ? m[1] : "";
}

/** Who did it, as a code the component turns into words. */
export function actorOf(row) {
  if (row?.agent_type === MCP_AGENT) return { kind: "outside_agent", name: agentName(row) };
  if (row?.source === Source.USER) return { kind: "you", name: "" };
  if (row?.source === Source.AUTO) return { kind: "auto", name: "" };
  return { kind: "duct", name: "" };
}

function kindOf(row) {
  const action = row.action || "";
  if (action.startsWith(CHANGE_PREFIX)) return EntryKind.CHANGE;
  switch (action) {
    case Action.GTM_PUBLISHED:
      return EntryKind.PUBLISH;
    case Action.ARTIFACT_CREATED:
    case Action.ARTIFACT_VERSION:
      return EntryKind.DOCUMENT;
    case Action.PROJECT_EDITED:
      return EntryKind.PROJECT_EDIT;
    case Action.PROJECT_EDIT_UNDONE:
      return EntryKind.PROJECT_UNDO;
    case Action.PROJECT_DRAFTED:
    case Action.PROJECT_CREATED:
      return EntryKind.PROJECT_DRAFT;
    case Action.CONNECTOR_BOUND:
    case Action.CONNECTOR_UNBOUND:
      return EntryKind.CONNECTOR;
    case Action.POST_FAILED:
      return EntryKind.POST_FAILED;
    default:
      return row.category === Category.SCHEDULE && action === Action.SCHEDULE_RUN ? EntryKind.SCHEDULE : EntryKind.OTHER;
  }
}

/**
 * Raw rows (newest first, as the API returns them) → entries, newest first.
 *
 * An entry is `{ id, kind, at, row, steps, count }`: `row` is the newest row it
 * stands for, `steps` the transitions of a change set oldest first (each the
 * raw row), `count` how many scheduled runs it folds.
 *
 * Fold over everything loaded, not one page at a time: "Load older" can bring
 * the proposal of a change whose apply is already on screen, and it belongs
 * in that entry's trail, not on a line of its own.
 */
export function toEntries(rows) {
  const entries = [];
  const changes = new Map();
  const runs = new Map();
  for (const row of rows || []) {
    if (!row || !row.action) continue;
    const kind = kindOf(row);
    if (kind === EntryKind.CHANGE && row.target_id) {
      const open = changes.get(row.target_id);
      if (open) {
        open.steps.unshift(row);
        continue;
      }
      const entry = { id: row.id, kind, at: row.created_at, row, steps: [row], count: 1 };
      changes.set(row.target_id, entry);
      entries.push(entry);
      continue;
    }
    if (kind === EntryKind.SCHEDULE) {
      const key = `${row.target_id}|${dayKey(row.created_at)}|${row.data?.outcome || ""}`;
      const open = runs.get(key);
      if (open) {
        open.count += 1;
        continue;
      }
      const entry = { id: row.id, kind, at: row.created_at, row, steps: [], count: 1 };
      runs.set(key, entry);
      entries.push(entry);
      continue;
    }
    entries.push({ id: row.id, kind, at: row.created_at, row, steps: [], count: 1 });
  }
  return entries;
}

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Which bucket a timestamp falls in, relative to `now`, in local time. */
export function bucketOf(at, now = new Date()) {
  const d = toDate(at);
  if (!d) return { bucket: DayBucket.MONTH, key: "unknown", date: null };
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return { bucket: DayBucket.TODAY, key: dayKey(d), date: d };
  if (days === 1) return { bucket: DayBucket.YESTERDAY, key: dayKey(d), date: d };
  if (days < 7) return { bucket: DayBucket.WEEKDAY, key: dayKey(d), date: d };
  const month = `${d.getFullYear()}-${d.getMonth()}`;
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
    return { bucket: DayBucket.THIS_MONTH, key: `m-${month}`, date: d };
  }
  return { bucket: DayBucket.MONTH, key: `m-${month}`, date: d };
}

/** Entries → `[{ key, bucket, date, entries }]`, newest group first. */
export function groupByDay(entries, now = new Date()) {
  const groups = [];
  const byKey = new Map();
  for (const entry of entries || []) {
    const { bucket, key, date } = bucketOf(entry.at, now);
    let group = byKey.get(key);
    if (!group) {
      group = { key, bucket, date, entries: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}

/** How many entries happened today, and whether the count may be short of the truth. */
export function todayCount(entries, { hasOlder = false, now = new Date() } = {}) {
  const today = (entries || []).filter((e) => bucketOf(e.at, now).bucket === DayBucket.TODAY);
  // Every loaded entry is from today and the server has more: the page holds
  // fewer of today's than happened, so the count is a floor, not a total.
  const capped = hasOlder && today.length === (entries || []).length;
  return { count: today.length, capped };
}

/** The change sets on this project still waiting for a yes, newest first. */
export function waitingChangeSets(changeSets, projectId) {
  return (changeSets || [])
    .filter((cs) => cs && cs.status === "proposed" && (!projectId || cs.project_id === projectId))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

/** A waiting change set's facts: how many changes, how many guardrails held back. */
export function changeSetCounts(cs) {
  const changes = Array.isArray(cs?.changes) ? cs.changes : [];
  return {
    total: changes.length,
    held: changes.filter((c) => c?.status === "blocked").length,
    autoEligible: Boolean(cs?.auto_apply_eligible),
  };
}

/** The step of a change's trail that matters, as a code. */
export function stepOf(row) {
  switch (row?.action) {
    case Action.PROPOSED:
      return "proposed";
    case Action.APPROVED:
      return "approved";
    case Action.REJECTED:
      return "rejected";
    case Action.APPLIED:
    case Action.AUTO_APPLIED:
      return "applied";
    case Action.PARTIALLY_APPLIED:
      return "partial";
    case Action.FAILED:
      return "failed";
    case Action.ROLLBACK_REQUESTED:
      return "rollback_requested";
    case Action.ROLLED_BACK:
      return "rolled_back";
    case Action.ROLLBACK_PARTIAL:
      return "rollback_partial";
    default:
      return "other";
  }
}

/** Whether a change entry is still waiting for someone's yes. */
export function isWaiting(entry) {
  return entry?.kind === EntryKind.CHANGE && stepOf(entry.row) === "proposed";
}
