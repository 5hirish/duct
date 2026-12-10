// What a staged change says to the person reviewing it.
//
// Two surfaces review change sets: the chat's card (ChangeSetCard) and the
// sheet on /execute (ChangeSetSheet). Both must say the same thing about a
// change that cannot go ahead, because that line is the safety surface; two
// copies of it had already drifted apart once. So the per-change rules live
// here, and both read a change in one shape: the card's (`cardChange`).
//
// `changeVisual` is the picture of a change, before → after, taken from what
// the executor's preview wrote today: its `diff` line, its `current`
// snapshot and the payload. A typed preview shape per executor would make
// this exact; until then an op this cannot read falls back to the diff as
// words, never to nothing.

import { msg } from "@lingui/core/macro";

/** An API change row → the card's shape. `prev` keeps flags the API row does
 *  not carry (`destructive` only arrives on the SSE card). */
export function cardChange(c, prev) {
  const preview = c.preview || {};
  return {
    id: c.id,
    op_type: c.op_type,
    summary: c.summary || "",
    status: c.status || "",
    diff: preview.diff || "",
    warnings: preview.warnings || [],
    guardrail_violations: c.guardrail_violations || [],
    scope_violations: c.scope_violations || [],
    drifted: !!c.drift,
    preview_error: preview.error || "",
    apply_error: c.result?.error || "",
    rollback_error: c.result?.rollback_error || "",
    payload: c.payload || {},
    destructive: prev?.destructive ?? false,
  };
}

/** Held back: by a rule, a missing permission, drift, or a preview that failed. */
export function isHeld(change) {
  return change.status === "blocked" || !!change.preview_error;
}

/** A change a click could still approve. */
export function isApprovable(change) {
  return ["proposed", "approved"].includes(change.status) && !change.preview_error;
}

/** A change as a sentence: what the preview found it would do, else the
 *  agent's own line, else its operation in words. Never a raw identifier. */
export function changeText(change) {
  return change.diff || change.summary || opWords(change.op_type);
}

/** The agent's line first, for a row whose picture carries the diff. */
export function changeTitle(change) {
  return change.summary || change.diff || opWords(change.op_type);
}

function opWords(opType) {
  return String(opType || "").split(".").pop().replace(/_/g, " ");
}

/**
 * Why a change did not go ahead, each reason in full: the card exists so
 * that nothing a rule stopped is summarised away. Takes `i18n` and writes
 * with `msg`: a `t` handed to a plain function is not the macro and
 * translates nothing (app/AGENTS.md, "Interface language").
 *
 * `plain` swaps the executor's raw error for a sentence a person can read;
 * the sheet keeps the raw text under Technical details, so nothing is lost.
 */
export function heldReasons(change, i18n, { plain = false } = {}) {
  const reasons = (change.guardrail_violations || []).map((rule) =>
    plain ? i18n._(msg`Stopped by your guardrail: “${rule}”`) : rule,
  );
  if ((change.scope_violations || []).length) {
    reasons.push(i18n._(msg`Duct needs more access to this account before it can make this change.`));
  }
  if (change.drifted) {
    reasons.push(i18n._(msg`Changed in the account after you approved it, so it was not applied. Ask for a fresh proposal.`));
  }
  const previewError = change.preview_error;
  if (previewError) {
    reasons.push(
      plain
        ? i18n._(msg`Duct couldn’t check this change against your account.`)
        : i18n._(msg`Preview failed: ${previewError}`),
    );
  }
  return reasons;
}

// Ops whose rollback does not put things back as they were: a GA4 audience
// cannot be unarchived (a recreated one starts from zero members), and a
// relinked Ads account does not backfill the gap. Their executors say so in
// their own warnings; the sheet must not promise otherwise.
const NOT_FULLY_REVERSIBLE = new Set(["ga4.archive_audience", "ga4.delete_google_ads_link"]);

/** Every change here can be put back by Roll back. `ops` maps op_type to the
 *  /ops row; an op the map does not know is not promised. */
export function allReversible(changes, ops) {
  return (
    changes.length > 0 &&
    changes.every((c) => ops?.[c.op_type]?.supports_rollback && !NOT_FULLY_REVERSIBLE.has(c.op_type))
  );
}

// The executors' diff lines that read "<what>: <before> → <after>"
// (backend/service/execution/google_ads_exec.py: pause, status, budget,
// bidding). The last colon before the arrow ends the "what".
const ARROW_DIFF = /:\s*([^:]+?)\s*(?:→|->)\s*(.+)$/;
const KEYWORD_OPS = new Set(["google_ads.add_negative_keywords", "google_ads.add_keywords"]);
const BUDGET_OP = "google_ads.set_campaign_budget";
// How many terms a row shows before "+N more".
export const TERMS_SHOWN = 3;

/**
 * The picture of a change, or null when today's data has none.
 *
 *   { kind: "diff", before, after }   each side { code } (a status the app
 *                                     names), { amount, per: "day" } or { text }
 *   { kind: "terms", terms, more }    keywords: the first few, and the rest
 */
export function changeVisual(change) {
  const op = change.op_type;
  if (KEYWORD_OPS.has(op)) {
    const words = keywordTexts(change);
    if (words.length) return { kind: "terms", terms: words.slice(0, TERMS_SHOWN), more: Math.max(0, words.length - TERMS_SHOWN) };
  }
  if (op === "ga4.create_key_event") return { kind: "diff", before: { code: "not_key_event" }, after: { code: "key_event" } };
  if (op === "ga4.delete_key_event") return { kind: "diff", before: { code: "key_event" }, after: { code: "not_key_event" } };
  const m = ARROW_DIFF.exec(change.diff || "");
  if (!m) return null;
  return { kind: "diff", before: side(m[1], op), after: side(m[2], op) };
}

function keywordTexts(change) {
  const fromPayload = (change.payload?.keywords || []).map((k) => (typeof k === "string" ? k : k?.text)).filter(Boolean);
  if (fromPayload.length) return fromPayload;
  // "Add 2 negative keyword(s) to campaign 9: [PHRASE] free, [EXACT] jobs"
  const list = (change.diff || "").split(": ").slice(1).join(": ");
  return list
    .split(", ")
    .map((s) => s.replace(/^\[[A-Z_]+\]\s*/, "").trim())
    .filter(Boolean);
}

function side(raw, op) {
  const value = raw.trim();
  if (op === BUDGET_OP) {
    const amount = Number(value);
    if (Number.isFinite(amount)) return { amount, per: "day" };
  }
  // ENABLED, PAUSED, REMOVED: Google's enum words, which the app names.
  if (/^[A-Z][A-Z_]+$/.test(value)) return { code: value.toLowerCase() };
  return { text: value };
}
