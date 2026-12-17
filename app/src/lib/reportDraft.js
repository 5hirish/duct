/**
 * A report on the canvas while the agent writes it.
 *
 * A page or app used to reach the board only once BuildReport stored it, two
 * to seven minutes into a job. Now the backend streams the call's arguments
 * as they are written (`ReportDrafts` in backend
 * agents/insights/report_tools.py): one TOOL_ACTIVITY of kind `draft` per
 * frame, upserted by the call's id, `running` while written (`meta.whole`
 * once the call is complete), then `success` with the stored ids or `error`
 * with how many lines the refusal listed. The reducer keeps the latest as
 * `reportDraft` (lib/agentSession.js) and the board draws it as one frame,
 * in its final place, that becomes the stored report there
 * (components/canvas/CanvasFrames.jsx).
 *
 * Pure functions, so the reducer, the board and the tests share them.
 *
 * - A refusal keeps what was shown and says how many lines are being fixed.
 *   A repair sends `edits`; once that call is whole they are applied here to
 *   what is on screen, the same find-and-replace the backend runs
 *   (agents/artifacts/patch.py), so the frame shows the fix before the store.
 * - A page streams as itself, but static: `staticPage` drops every script
 *   and the half-written tag at the end, so a partial document never runs.
 * - An app shows its run's figures as they arrive (`draftFigures`) and is
 *   compiled only once stored, where its files are whole and checked.
 */

import { StepStatus } from "./agentSteps";
import { artboardNamed } from "./artboards";

export const DraftState = Object.freeze({
  WRITING: "writing",   // the call's arguments are arriving
  CHECKING: "checking", // the call is whole; Duct is checking and storing it
  FIXING: "fixing",     // refused; the agent is sending the fix
  STORED: "stored",     // stored: the board swaps in the stored frame
});

/** What the draft is being written as, which picks how its body is drawn. */
export const DraftForm = Object.freeze({ PAGE: "page", APP: "app", SECTIONS: "sections", UNKNOWN: "" });

// The run's own fields, which the frame draws by name; every other key is
// data the report reads (`draftFigures`).
const RUN_FIELDS = new Set(["title", "window", "verdict", "summary", "takeaway", "sources", "could_not_check", "method_note"]);
const MAX_FIGURES = 6;

const isText = (v) => typeof v === "string";
const isObject = (v) => v != null && typeof v === "object" && !Array.isArray(v);

function formOf(args) {
  if (isText(args.page) && args.page) return DraftForm.PAGE;
  if (isObject(args.app)) return DraftForm.APP;
  if (Array.isArray(args.sections) && args.sections.length) return DraftForm.SECTIONS;
  return DraftForm.UNKNOWN;
}

function fromArgs(id, args, whole) {
  return {
    id,
    title: isText(args.title) ? args.title.trim() : "",
    ...(artboardNamed(args.artboard) ? { artboard: args.artboard } : {}),
    ...(Array.isArray(args.builds_on) && args.builds_on.length ? { buildsOn: args.builds_on.filter(isText) } : {}),
    run: isObject(args.run) ? args.run : {},
    page: isText(args.page) ? args.page : "",
    app: isObject(args.app) ? args.app : null,
    form: formOf(args),
    report: isText(args.report) ? args.report : "",
    state: whole ? DraftState.CHECKING : DraftState.WRITING,
    problems: 0,
    artifactId: "",
    groupId: "",
  };
}

/**
 * `edits` applied to a draft's page or app files and `run` merged over its
 * run, as the backend does: an edit applies only when its `find` occurs
 * exactly once, and a run key set to null is dropped. An edit that does not
 * apply is skipped; the stored report, not this preview, is the record.
 */
export function applyDraftEdits(draft, edits = [], run = null) {
  let page = draft.page;
  const files = draft.app?.files ? { ...draft.app.files } : null;
  for (const edit of Array.isArray(edits) ? edits : []) {
    if (!isObject(edit) || !isText(edit.find) || !edit.find || !isText(edit.replace)) continue;
    const target = files ? (edit.file && files[edit.file] != null ? edit.file : draft.app.entry) : "page.html";
    const text = files ? files[target] : page;
    if (!isText(text) || text.split(edit.find).length !== 2) continue;
    const next = text.replace(edit.find, () => edit.replace);
    if (files) files[target] = next;
    else page = next;
  }
  const merged = { ...draft.run };
  for (const [key, value] of Object.entries(isObject(run) ? run : {})) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return { ...draft, page, app: files ? { ...draft.app, files } : draft.app, run: merged };
}

/**
 * The draft after one `draft` activity. `prev` is the draft on screen, or
 * null. Returns null when there is nothing to draw (a store or a refusal
 * for a call this tab never saw written).
 */
export function foldDraft(prev, event) {
  const meta = isObject(event?.meta) ? event.meta : {};
  const id = String(event?.activity_id || "");
  if (event?.status === StepStatus.SUCCESS) {
    return prev ? { ...prev, state: DraftState.STORED, artifactId: String(meta.artifact_id || ""), groupId: String(meta.group_id || "") } : null;
  }
  if (event?.status === StepStatus.ERROR) {
    return prev ? { ...prev, state: DraftState.FIXING, problems: Math.max(1, Number(meta.problems) || 1) } : null;
  }
  const args = isObject(meta.draft) ? meta.draft : {};
  const whole = Boolean(meta.whole);
  const live = prev && prev.state !== DraftState.STORED ? prev : null;

  if (Array.isArray(args.edits)) {
    // A repair of what is on screen, or a revision of a stored report the
    // board already holds (no draft frame: its own frame updates on store).
    if (!live) return { ...fromArgs(id, args, whole), revision: true };
    // The base is what was on screen when this call began, so each frame of
    // the same call patches the same text.
    const base = live.id === id && live.base ? live.base : { ...live, base: null };
    if (!whole) return { ...live, id, base, state: DraftState.FIXING };
    const title = isText(args.title) && args.title.trim() ? args.title.trim() : base.title;
    return { ...applyDraftEdits(base, args.edits, args.run), id, title, base, state: DraftState.CHECKING, problems: live.problems };
  }
  // The whole report again, after a refusal: what was shown stays until the
  // new one is complete, so the frame never empties back to its first line.
  if (live && live.state === DraftState.FIXING && live.id !== id && !whole) return { ...live, id };
  return fromArgs(id, args, whole);
}

/** The verdict so far, or "". */
export function draftVerdict(draft) {
  const v = draft?.run?.verdict;
  return isText(v) ? v.trim() : "";
}

/** A draft worth a frame: it has its title and its verdict, or (from a
 *  model that wrote the page first) its title and a start on the page. */
export function draftReady(draft) {
  if (!draft || draft.revision || !draft.title) return false;
  return Boolean(draftVerdict(draft)) || draft.form !== DraftForm.UNKNOWN;
}

/** The stored document the draft became, once the board's list has it. */
export function draftStoredAs(draft, docs = []) {
  if (draft?.state !== DraftState.STORED) return null;
  return docs.find((d) => (draft.artifactId && d.id === draft.artifactId) || (draft.groupId && d.group_id === draft.groupId)) || null;
}

/** The stored document a draft revises, if the board holds it. */
export function draftRevises(draft, docs = []) {
  if (!draft?.report || draft.state === DraftState.STORED) return null;
  return docs.find((d) => d.id === draft.report || d.group_id === draft.report) || null;
}

/**
 * A page as far as it is written, made inert: every script dropped (a
 * script cut off at the end takes the rest with it), and a tag cut off at
 * the end trimmed, so it does not print as text. Drawn in a frame with no
 * scripts allowed and the frame policy on, so this is belt and braces.
 */
export function staticPage(html) {
  let s = isText(html) ? html : "";
  s = s.replace(/<script\b[\s\S]*?<\/script\s*>/gi, "");
  const open = s.search(/<script\b/i);
  if (open >= 0) s = s.slice(0, open);
  const lt = s.lastIndexOf("<");
  if (lt > s.lastIndexOf(">")) s = s.slice(0, lt);
  return s;
}

/** Whether a page has written anything a reader could see yet: an element
 *  inside its body. Until then the frame shows its skeleton, not a blank. */
export function pageHasBody(html) {
  const at = isText(html) ? html.search(/<body\b[^>]*>/i) : -1;
  if (at < 0) return false;
  const rest = html.slice(at).replace(/^<body\b[^>]*>/i, "");
  return /<(?!\/?body\b)[a-z]/i.test(rest);
}

/**
 * Up to six figures from a run as it arrives, for an app's frame: a number
 * the run holds at its top level or one level in, and how many rows a list
 * has so far. Labels are the run's own keys; this draws data, not copy.
 */
export function draftFigures(run, max = MAX_FIGURES) {
  const out = [];
  const label = (...keys) => keys.join(" · ").replace(/_/g, " ");
  for (const [key, value] of Object.entries(isObject(run) ? run : {})) {
    if (out.length >= max) break;
    if (RUN_FIELDS.has(key)) continue;
    if (typeof value === "number" && Number.isFinite(value)) out.push({ key, label: label(key), value });
    else if (Array.isArray(value) && value.length) out.push({ key, label: label(key), value: value.length, rows: true });
    else if (isObject(value)) {
      for (const [sub, v] of Object.entries(value)) {
        if (out.length >= max) break;
        if (typeof v === "number" && Number.isFinite(v)) out.push({ key: `${key}.${sub}`, label: label(key, sub), value: v });
      }
    }
  }
  return out;
}
