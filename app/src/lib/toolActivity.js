"use client";

/**
 * What the agent did, as the transcript shows it.
 *
 * The backend sends one TOOL_ACTIVITY per allowlisted tool call, twice
 * (running, then the verdict), with structured fields and no prose — see
 * `backend/agents/core/activity.py`. This module is the client half: it
 * normalises an event into the row the chat renders, groups a burst of them,
 * and rebuilds the same rows from a stored thread, where the only record is
 * the recorder's raw `tool_use` / `tool_result` pairs.
 *
 * Two paths, one shape, on purpose. A reopened thread that showed a different
 * set of rows from the live one would make the transcript a worse record than
 * the database it came from — which is exactly what the Data pane did before
 * `insightsHistory` was written to match it.
 */

import { ActivityKind } from "./agentEvents";
import { StepStatus } from "./agentSteps";
import { mediaUrl } from "./contentApi";

const TOOL_USE = "tool_use";
const TOOL_RESULT = "tool_result";
// A sub-agent's answer, as much of it as belongs in a transcript row. The
// backend caps its own copy at the same length (agents/core/activity.py).
const SUMMARY_CHARS = 140;
// The verifier's report rides whole: its row counts the figures in it and
// opens to the list (backend `REPORT_CHARS`, `VERIFY_SUBAGENT`).
const REPORT_CHARS = 4000;
const VERIFY_SUBAGENT = "verify";

/**
 * Tool name → kind, the client's copy of the backend allowlist.
 *
 * It exists for the replay path only: a live run is told the kind. Keeping
 * the two in step is the same discipline the event enums are under, and
 * `backend/tests/test_app_event_contract.py` reads this table to enforce it.
 */
export const ACTIVITY_TOOLS = Object.freeze({
  FetchData: ActivityKind.DATA,
  WebSearch: ActivityKind.WEB_SEARCH,
  WebFetch: ActivityKind.WEB_FETCH,
  FetchPages: ActivityKind.WEB_FETCH,
  CrawlSite: ActivityKind.WEB_FETCH,
  generate_image: ActivityKind.IMAGE,
  edit_image: ActivityKind.IMAGE,
  generate_video: ActivityKind.VIDEO,
  render_slide: ActivityKind.SLIDE,
  task: ActivityKind.SUBAGENT,
  Spawn: ActivityKind.SUBAGENT,
  SearchMemory: ActivityKind.MEMORY,
  GetMemory: ActivityKind.MEMORY,
  ListDataSources: ActivityKind.CONTEXT,
  GetArtifact: ActivityKind.ARTIFACT,
  ListArtifacts: ActivityKind.ARTIFACT,
  ListConnectedTools: ActivityKind.CONNECTED_TOOL,
  CallConnectedTool: ActivityKind.CONNECTED_TOOL,
  ProjectContext: ActivityKind.CONTEXT,
  fetch_brand_context: ActivityKind.CONTEXT,
  fetch_topic_bank: ActivityKind.CONTEXT,
  fetch_format_library: ActivityKind.CONTEXT,
  fetch_avatar_library: ActivityKind.CONTEXT,
  fetch_content_history: ActivityKind.CONTEXT,
  fetch_content_assets: ActivityKind.CONTEXT,
  fetch_discovered_references: ActivityKind.CONTEXT,
  discover_tiktok: ActivityKind.CONTEXT,
  fetch_post: ActivityKind.CONTEXT,
  fetch_panel_posts: ActivityKind.CONTEXT,
  fetch_slide_context: ActivityKind.CONTEXT,
  read_shipped_work: ActivityKind.CONTEXT,
  open_plan: ActivityKind.CONTEXT,
  open_post: ActivityKind.CONTEXT,
  submit_plan: ActivityKind.ACTION,
  revise_plan_days: ActivityKind.ACTION,
  submit_post_draft: ActivityKind.ACTION,
  edit_slide: ActivityKind.ACTION,
  restore_slide: ActivityKind.ACTION,
  import_from_folder: ActivityKind.ACTION,
  look_at_video: ActivityKind.ACTION,
  read_speech: ActivityKind.ACTION,
  propose_cuts: ActivityKind.ACTION,
  edit_video: ActivityKind.ACTION,
  submit_assessment: ActivityKind.ACTION,
  publish_post: ActivityKind.ACTION,
  mark_posted: ActivityKind.ACTION,
  log_metrics: ActivityKind.ACTION,
});

/** A picture or a clip out of an attached folder, into the post. */
export const FOLDER_IMPORT_TOOL = "import_from_folder";

/** Work on a video in an attached folder (backend agents/tools/video/tools.py). */
export const VIDEO_TOOLS = Object.freeze({ LOOK: "look_at_video", LISTEN: "read_speech", EDIT: "edit_video", CUTS: "propose_cuts" });

// The tools that say one file by its own name and keep the reason off the row:
// the sentence they answer with is written for the model.
const FILE_TOOLS = new Set([FOLDER_IMPORT_TOOL, VIDEO_TOOLS.LOOK, VIDEO_TOOLS.LISTEN, VIDEO_TOOLS.CUTS]);

// The runner's own notice that the turn was enriched, not a tool the model
// called (agents/core/activity.PROJECT_CONTEXT_TOOL).
export const PROJECT_CONTEXT_TOOL = "ProjectContext";

/** The connected-tool listing, as opposed to a call (`meta.listing` live). */
const CONNECTED_LISTING_TOOL = "ListConnectedTools";

/**
 * A connected tool's outcomes that are an answer rather than a failure: the
 * person skipped it, the run had nobody to ask, or the call was too long to
 * show for approval and nothing was sent. The row carries no error for these,
 * and the card draws them as a decision, not in red.
 */
export const CONNECTED_DECISIONS = new Set(["skipped", "needs_approval", "arguments_too_long"]);

// Outcomes whose message never reaches a row (backend `_CONNECTED_QUIET`): a
// skip's message is addressed to the model, and a protocol or tool error is
// the server's own words — bytes a third party wrote, which a card never
// holds. The reason alone picks the sentence.
const CONNECTED_QUIET = new Set([...CONNECTED_DECISIONS, "protocol_error", "tool_error"]);

/** The stored CONTEXT row → the "Read project context" row the run drew
 *  live. Only the blocks the run had something for; a resume's row is a
 *  review record, not a second notice. Null when there is nothing to say. */
export function contextActivity(data, id = "") {
  if (!data || typeof data !== "object" || data.resume) return null;
  const blocks = data.blocks && typeof data.blocks === "object" ? data.blocks : {};
  const present = Object.entries(blocks)
    .filter(([, v]) => !(v == null || v === "" || v === false || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length)))
    .map(([k]) => k);
  return {
    id: id || `context-${present.join("-")}`,
    kind: ActivityKind.CONTEXT,
    tool: PROJECT_CONTEXT_TOOL,
    status: StepStatus.SUCCESS,
    title: "",
    subtitle: "",
    source: "",
    meta: { blocks: present, resume: false },
    error: "",
    reason: "",
  };
}

/** Resolve the media paths a card carries (`images`, `videos`) against the
 *  API origin, the way every other client of the media routes does. */
function withMediaUrls(meta) {
  const out = { ...meta };
  if (Array.isArray(meta.images)) out.images = meta.images.map(mediaUrl);
  if (Array.isArray(meta.videos)) out.videos = meta.videos.map(mediaUrl);
  return out;
}

/** A live event as the transcript row. Unknown kinds are dropped, not guessed
 *  at: an app deployed behind the backend should stay quiet about a card it
 *  cannot draw, the way it does for an unknown step id. */
export function activityFromEvent(event) {
  const kind = event?.kind || "";
  if (!Object.values(ActivityKind).includes(kind)) return null;
  const meta = event.meta && typeof event.meta === "object" ? event.meta : {};
  return {
    id: event.activity_id || "",
    kind,
    tool: event.tool || "",
    status: event.status || StepStatus.RUNNING,
    title: event.title || "",
    subtitle: event.subtitle || "",
    source: event.source || "",
    // A picture's address is resolved here, once, where every other client of
    // the media routes resolves it: the backend sends the path it stored
    // (`/uploads/…`), and the API that serves it is not the origin the app is
    // on. A component that took the raw path would render a broken image on
    // the desktop shell, whose API is a loopback port.
    meta: withMediaUrls(meta),
    error: event.error || "",
    reason: event.reason || "",
    // A helper's own call (Spawn, backend agents/insights/spawn_tools.py):
    // drawn under the helper's row, never as a row of the transcript.
    parentId: event.parent_id || "",
  };
}

/**
 * The helper's row with `child` in its list, updated in place when the same
 * call arrives again with its verdict. A new object, so a memoised row sees
 * the change; the parent's own fields are untouched.
 */
export function withChild(parent, child) {
  const children = Array.isArray(parent?.children) ? parent.children : [];
  const at = children.findIndex((c) => c.id === child.id);
  const next = at < 0 ? [...children, child] : children.map((c, i) => (i === at ? child : c));
  return { ...parent, children: next };
}

/** The recorder stores a tool's return as the JSON string it handed the model;
 *  anything else (content blocks, an over-cap preview) yields null and the
 *  caller falls back to the call's own arguments. */
function envelope(result) {
  if (result && typeof result === "object" && !Array.isArray(result)) return result;
  if (typeof result !== "string") return null;
  try {
    const parsed = JSON.parse(result);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function host(url) {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname;
  } catch {
    return "";
  }
}

function rowCount(data) {
  if (Array.isArray(data)) return data.length;
  if (data && typeof data === "object") {
    for (const key of ["rows", "items", "results"]) {
      if (Array.isArray(data[key])) return data[key].length;
    }
  }
  return null;
}

/** A listing's size: its own `count`, else the first list at the top level. */
/** The content agents' TikTok search (agents/tools/discover.py). */
const TIKTOK_SEARCH_TOOL = "discover_tiktok";

function hashtagTitle(tags) {
  return (Array.isArray(tags) ? tags : [])
    .map((t) => String(t || "").trim().replace(/^#+/, ""))
    .filter(Boolean)
    .map((t) => `#${t}`)
    .join(" ");
}

function listLen(env) {
  if (!env) return null;
  if (typeof env.count === "number") return env.count;
  for (const value of Object.values(env)) {
    if (Array.isArray(value)) return value.length;
  }
  return null;
}

/** A strict verdict: an envelope with a status is ok only when it says so;
 *  the rest go by the harness's error flag. What the backend's data, search
 *  and connected-tool mappers apply. */
function okOf(env, isError) {
  if (env && "status" in env) return ["ok", "received", "success"].includes(env.status);
  return !isError;
}

// The backend's `_OK_STATUSES` and `_FAIL_STATUSES` (agents/core/activity.py).
const OK_STATUSES = new Set(["ok", "received", "success", "proposed"]);
const FAIL_STATUSES = new Set(["error", "failed", "failure"]);

/** The backend's `_ok`, which its action mapper applies: a status
 *  that is a verdict says so; any other status is the thing's own state (a
 *  post's "scheduled", a post's "draft") and the harness's error flag
 *  decides. The strict rule painted a reopened publish red. */
function verdictOf(env, isError) {
  const status = env?.status;
  if (OK_STATUSES.has(status)) return true;
  if (FAIL_STATUSES.has(status)) return false;
  return !isError;
}

/** The person's answer on an approval card, when a result carries one. */
function decisionOf(env) {
  const status = String(env?.status || "");
  return CONNECTED_DECISIONS.has(status) ? status : "";
}

// One page of a crawl as the audit writes it for the model, and how many of
// them a row names: the backend's `_CRAWLED_PAGE` and `CRAWL_URLS_SHOWN`
// (agents/core/activity.py).
const CRAWLED_PAGE = /<page url="([^"]*)" type="[^"]*" status="(\d+)">/g;
const CRAWL_URLS_SHOWN = 10;

/** One stored call → the row it was live. `args` is the recorded input, `env`
 *  the parsed result envelope (null when it could not be parsed). */
function replayRow({ tool, id, args, env, raw, isError }) {
  const kind = ACTIVITY_TOOLS[tool];
  const ok = okOf(env, isError);
  const base = { id, kind, tool, status: ok ? StepStatus.SUCCESS : StepStatus.ERROR, meta: {}, error: "", reason: "" };
  if (tool === "FetchPages") {
    const urls = (Array.isArray(args.urls) ? args.urls : []).filter(Boolean);
    const pages = Array.isArray(env?.pages) ? env.pages : [];
    const errors = Array.isArray(env?.errors) ? env.errors : [];
    const some = !isError && (pages.length > 0 || errors.length === 0);
    return {
      ...base,
      status: some ? StepStatus.SUCCESS : StepStatus.ERROR,
      title: urls.length ? host(urls[0]) : "",
      meta: { urls, count: env ? pages.length : urls.length, failed: errors.length },
      error: some ? "" : errors.slice(0, 3).join("; "),
    };
  }
  if (tool === "CrawlSite") {
    // A crawl answers with the audit's own text, a tag a page; a refusal is
    // an envelope. Counted as the backend counts it live (`_crawl_finish`).
    const pages = env ? [] : [...String(raw || "").matchAll(CRAWLED_PAGE)];
    const read = pages.filter(([, , status]) => status !== "0").map(([, url]) => url);
    const some = ok && read.length > 0;
    return {
      ...base,
      status: some ? StepStatus.SUCCESS : StepStatus.ERROR,
      title: host(args.url || "") || args.url || "",
      meta: { urls: read.slice(0, CRAWL_URLS_SHOWN), count: read.length, failed: pages.length - read.length },
      error: some ? "" : String(env?.message || ""),
    };
  }
  if (kind === ActivityKind.MEMORY) {
    if (tool === "GetMemory") {
      const memory = env?.memory && typeof env.memory === "object" ? env.memory : null;
      return {
        ...base,
        status: memory && ok ? StepStatus.SUCCESS : StepStatus.ERROR,
        title: memory?.title || args.memory_id || "",
        meta: { read: true, memory_id: memory?.memory_id || memory?.id || "" },
        error: memory && ok ? "" : String(env?.message || ""),
      };
    }
    const count = typeof env?.count === "number" ? env.count : null;
    return { ...base, title: args.query || "", meta: count === null ? {} : { count }, error: ok ? "" : String(env?.message || "") };
  }
  if (kind === ActivityKind.CONTEXT) {
    const count = ok ? listLen(env) : null;
    // The TikTok search (backend `_tiktok_start`): titled by its hashtags, and
    // a skip is the person's answer on the card, not an error to repeat.
    const tiktok = tool === TIKTOK_SEARCH_TOOL;
    const decision = decisionOf(env);
    return {
      ...base,
      status: decision ? StepStatus.ERROR : base.status,
      reason: decision,
      title: tiktok ? hashtagTitle(args.hashtags) : args.post_id || args.slide_id || args.query || "",
      meta: count === null ? {} : { count },
      error: ok || (tiktok && CONNECTED_QUIET.has(String(env?.status || ""))) ? "" : String(env?.message || ""),
    };
  }
  if (kind === ActivityKind.ARTIFACT) {
    if (tool === "ListArtifacts") {
      const rows = Array.isArray(env?.artifacts) ? env.artifacts : [];
      return { ...base, status: isError ? StepStatus.ERROR : StepStatus.SUCCESS, title: "", meta: { listing: true, count: rows.length } };
    }
    const found = Boolean(env?.artifact_id) && !isError;
    return {
      ...base,
      status: found ? StepStatus.SUCCESS : StepStatus.ERROR,
      title: env?.title || args.artifact_id || "",
      meta: { artifact_id: env?.artifact_id || args.artifact_id || "", kind: env?.kind || "", version: typeof env?.version === "number" ? env.version : null },
      error: found ? "" : (typeof raw === "string" && !env ? raw.trim() : String(env?.message || "")),
    };
  }
  if (tool === VIDEO_TOOLS.EDIT) {
    return { ...base, status: verdictOf(env, isError) ? StepStatus.SUCCESS : StepStatus.ERROR, title: args.title || args.name || "" };
  }
  if (FILE_TOOLS.has(tool)) {
    // The backend's `_import_finish`: the file by its own name, never a path,
    // and no reason, because the tool's sentence is written for the model.
    const name = String(args.path || "").replace(/\/+$/, "").split("/").pop();
    return { ...base, status: verdictOf(env, isError) ? StepStatus.SUCCESS : StepStatus.ERROR, title: name };
  }
  if (kind === ActivityKind.ACTION) {
    const meta = {};
    for (const key of ["post_id", "slide_id", "status", "scheduled_at"]) if (env?.[key]) meta[key] = String(env[key]);
    // The row names the thing by its words (a topic, a headline), never by
    // a row id the person has no way to read.
    const title = env?.topic || env?.headline || args.title || args.topic || "";
    // A publish the person said no to (backend `_action_finish`): their
    // answer, never "Published the post" and never a failure.
    const decision = decisionOf(env);
    if (decision) return { ...base, status: StepStatus.ERROR, reason: decision, title, meta, error: "" };
    const done = verdictOf(env, isError);
    return {
      ...base,
      status: done ? StepStatus.SUCCESS : StepStatus.ERROR,
      title,
      meta,
      error: done ? "" : String(env?.message || env?.error || ""),
    };
  }
  if (kind === ActivityKind.CONNECTED_TOOL) {
    // The backend's verdict, restated (`_connected_done`): a listing that
    // reached every server has no status, a call says "ok", and anything else
    // is a state the row names.
    const status = String(env?.status || "");
    const done = !isError && (status === "" || status === "ok");
    return {
      ...base,
      status: done ? StepStatus.SUCCESS : StepStatus.ERROR,
      title: String(args.tool || ""),
      source: String(args.server || ""),
      subtitle: String(env?.name || ""),
      meta: { listing: tool === CONNECTED_LISTING_TOOL },
      error: done || CONNECTED_QUIET.has(status) ? "" : String(env?.message || ""),
      reason: done ? "" : status,
    };
  }
  if (kind === ActivityKind.DATA) {
    const meta = {
      date_from: env?.date_from || args.date_from || "",
      date_to: env?.date_to || args.date_to || "",
    };
    const rows = rowCount(env?.data);
    if (rows !== null) meta.rows = rows;
    // The account FetchData chose on the way (backend `_data_finish`).
    const chosen = ok && env?.account_chosen && typeof env.account_chosen === "object" ? env.account_chosen : null;
    const account = String(chosen?.account_name || chosen?.account_id || "").trim();
    if (account) meta.account = account.slice(0, SUMMARY_CHARS);
    return {
      ...base,
      title: env?.entity_id || args.entity_id || "",
      source: env?.connector_id || String(env?.entity_id || args.entity_id || "").split("_")[0],
      meta,
      // What the provider said, where the result keeps it apart from the
      // sentence telling the model what to do next (backend `_data_finish`).
      error: ok ? "" : String(env?.provider_said ?? env?.message ?? ""),
      reason: ok ? "" : String(env?.status || ""),
    };
  }
  if (kind === ActivityKind.WEB_SEARCH) {
    const sources = Array.isArray(env?.sources) ? env.sources : [];
    return {
      ...base,
      title: env?.query || args.query || "",
      meta: {
        sources: sources.map((s) => ({ title: s?.title || host(s?.url || ""), url: s?.url || "" })),
        source_count: sources.length,
        grounded: Boolean(env?.grounded),
      },
      error: ok ? "" : String(env?.message || ""),
    };
  }
  if (kind === ActivityKind.WEB_FETCH) {
    const url = env?.url || args.url || "";
    return {
      ...base,
      title: host(url) || url,
      meta: { url, truncated: Boolean(env?.truncated) },
      error: ok ? "" : String(env?.message || ""),
    };
  }
  if (kind === ActivityKind.IMAGE) {
    const images = (Array.isArray(env?.asset_urls) ? env.asset_urls : []).filter(Boolean).map(mediaUrl);
    return {
      ...base,
      status: images.length && !isError ? StepStatus.SUCCESS : StepStatus.ERROR,
      title: args.prompt || "",
      meta: { images, model: env?.model || "", attached_to: env?.attached_to || "" },
    };
  }
  if (kind === ActivityKind.VIDEO) {
    const url = env?.url || "";
    return {
      ...base,
      status: url && !isError ? StepStatus.SUCCESS : StepStatus.ERROR,
      title: args.prompt || "",
      meta: {
        videos: url ? [mediaUrl(url)] : [],
        model: env?.model || "",
        duration_seconds: Number.isInteger(env?.duration_seconds) ? env.duration_seconds : null,
        cost_usd: typeof env?.cost_usd === "number" ? env.cost_usd : null,
      },
      error: url && !isError ? "" : String(env?.message || ""),
    };
  }
  if (kind === ActivityKind.SLIDE) {
    const url = env?.asset_url || "";
    return {
      ...base,
      status: url && !isError ? StepStatus.SUCCESS : StepStatus.ERROR,
      title: env?.slide_id || args.slide_id || "",
      meta: { images: url ? [mediaUrl(url)] : [], note: env?.note || "" },
    };
  }
  // Sub-agent: what comes back is the agent's own answer, in prose — there is
  // no envelope to parse, and the answer is the whole point of the row.
  // A helper started in the background answers at once with its id; its
  // report is the second answer to the same call, which takes this row's place.
  const started = tool === "Spawn" && args.background && env?.helper;
  const answer = typeof raw === "string" && !started ? raw.trim() : "";
  const meta = { brief: args.description || args.task || "", summary: answer.slice(0, SUMMARY_CHARS) };
  if (args.subagent_type === VERIFY_SUBAGENT && answer && !isError) meta.report = answer.slice(0, REPORT_CHARS);
  return { ...base, title: args.subagent_type || args.name || "agent", meta };
}

/**
 * Every allowlisted call's arguments, by tool_use_id.
 *
 * A stored result carries its own envelope but not what was asked for, and
 * the two together make a better row than either — "landing pages" comes
 * from the call, the window and the verdict from the result.
 */
export function activityCallIndex(events) {
  const calls = new Map();
  for (const ev of events || []) {
    if (ev?.kind === TOOL_USE && ev.data?.tool_use_id && ACTIVITY_TOOLS[ev.data.name]) {
      calls.set(ev.data.tool_use_id, ev.data.input && typeof ev.data.input === "object" ? ev.data.input : {});
    }
  }
  return calls;
}

/**
 * One stored row → the activity row it was live, or null when it is not one.
 *
 * Only a `tool_result` makes a row: a `tool_use` with no result is a run that
 * was cut off, and a card stuck on "running" for ever is worse than no card.
 */
export function activityFromStored(ev, calls) {
  if (ev?.kind !== TOOL_RESULT) return null;
  const tool = ev.data?.name || "";
  if (!ACTIVITY_TOOLS[tool]) return null;
  const id = ev.data.tool_use_id || "";
  const row = replayRow({
    tool,
    id: id || `${tool}-${calls?.size ?? 0}`,
    args: calls?.get(id) || {},
    env: envelope(ev.data.result),
    raw: ev.data.result,
    isError: Boolean(ev.data.is_error),
  });
  // A helper's own call, stored with the Spawn call it belongs to (backend
  // agents/insights/spawn_tools.py): drawn under that helper, as it was live.
  return row && ev.data.parent_id ? { ...row, parentId: ev.data.parent_id } : row;
}

/**
 * `rows` with one stored activity placed as it was live: under its helper
 * when it is a helper's call, in place of the row with the same id when the
 * call answered twice (a helper started in the background answers once with
 * its id and again with its report), and at the end otherwise.
 *
 * A helper that was waited for answers after its own calls, so those are
 * stored first: `waiting` (a Map the caller keeps for the whole pass) holds
 * them until their helper's row arrives. One whose helper never does is not
 * drawn, as the live transcript does not draw it.
 */
export function placeStoredActivity(rows, activity, toRow, isRow, waiting) {
  const at = rows.findIndex((m) => isRow(m) && m.activity?.id === (activity.parentId || activity.id));
  if (activity.parentId) {
    if (at < 0) {
      waiting.set(activity.parentId, [...(waiting.get(activity.parentId) || []), activity]);
      return rows;
    }
    const next = rows.slice();
    next[at] = { ...next[at], activity: withChild(next[at].activity, activity) };
    return next;
  }
  const children = [...(at < 0 ? [] : rows[at].activity?.children || []), ...(waiting.get(activity.id) || [])];
  waiting.delete(activity.id);
  const row = toRow(children.length ? { ...activity, children } : activity);
  if (at < 0) return [...rows, row];
  const next = rows.slice();
  next[at] = row;
  return next;
}

/** Stored conversation rows (`{ kind, data }`) → activity rows, in order. */
export function activitiesFromEvents(events) {
  const calls = activityCallIndex(events);
  const waiting = new Map();
  let out = [];
  for (const ev of events || []) {
    const row = activityFromStored(ev, calls);
    if (row) out = placeStoredActivity(out, row, (activity) => ({ activity }), () => true, waiting);
  }
  return out.map((m) => m.activity);
}

/**
 * The thread's data pulls, deduped, newest window per source kept — what the
 * Data pane lists once the transcript carries the rows themselves. Grouped by
 * connector so a run that read GA4 four times reads as one source, four
 * windows, rather than four unrelated lines.
 */
export function dataSourceRollup(activities) {
  const groups = new Map();
  for (const row of activities || []) {
    if (row.kind !== ActivityKind.DATA) continue;
    const key = row.source || row.title;
    const group = groups.get(key) || { source: key, rows: [], ok: 0, failed: 0 };
    const seen = group.rows.some(
      (r) => r.title === row.title && r.meta?.date_from === row.meta?.date_from,
    );
    if (!seen) {
      group.rows.push(row);
      if (row.status === StepStatus.ERROR) group.failed += 1;
      else group.ok += 1;
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}
