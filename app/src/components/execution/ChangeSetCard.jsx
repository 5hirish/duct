"use client";

/**
 * The staged-execution review card — one component, every agent.
 *
 * It was defined inside the audit chat pane while audit was the only agent that
 * could propose changes. Insights is the second, which is the point at which
 * a shared component is worth writing rather than a copy: the approve/reject/
 * rollback buttons ARE the human review gate, and two drifting copies of a
 * safety surface is exactly the drift worth preventing.
 *
 * What the card must always show, at any autonomy level:
 *   - `destructive` per change — those never auto-apply and never will;
 *   - guardrail violations and preview errors, in full, not summarised away;
 *   - who applied it: a set marked "auto-applied" arrived without a click, and
 *     the user should be able to tell that at a glance and roll it back here.
 *
 * How it says those things matters as much as that it says them. The first
 * version painted every flag in its own colour — a red approve button, a red
 * "destructive" tag, an amber warning line, a red guardrail line — and the
 * card that exists to make a calm decision read as an alarm. Colour is now
 * spent once per row at most; the words carry the rest, and the summary line
 * above the buttons says how many changes are waiting on a person.
 *
 * And a click always changes the card. A decision that lands ends it on the
 * person's own line ("You approved this"). One that does not land leaves a
 * strip on the card saying so, the button reading "Try again", and the card
 * redrawn from the stored row, because a failure usually means the row moved
 * (applied from /execute, rejected in another tab). On 2026-12-08 a set whose
 * every preview had failed sat reading "Waiting for you" with a live Approve
 * that could only answer "Nothing approvable", and the card stayed exactly as
 * it was. Such a set now says it can't be applied and offers no Approve.
 */

import { useState, useEffect } from "react";
import { Ban, Check, Info, RotateCcw, TriangleAlert, X, Zap } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  approveChangeSet,
  applyChangeSet,
  getChangeSet,
  rejectChangeSet,
  rollbackChangeSet,
} from "@/lib/executionApi";
import { titleCase } from "@/lib/format";
import { CONNECTOR_NAMES } from "@/components/connections/logos";
import DecisionLine from "@/components/workspace/DecisionLine";

// The requests the card makes. A prop with the real ones as its default, so a
// `/preview` scene can hand in ones that fail. Pass one object that keeps its
// identity: the card reads the stored row again whenever this changes.
const EXECUTION_API = Object.freeze({
  get: getChangeSet,
  approve: approveChangeSet,
  apply: applyChangeSet,
  reject: rejectChangeSet,
  rollback: rollbackChangeSet,
});

// The API's answer when the row is no longer in the state the click assumed.
const HTTP_CONFLICT = 409;

/**
 * The per-change mark. Four states, four lucide glyphs — it was ✓ ✕ ↺ •, which
 * is emoji-as-icon, the tell DESIGN.md's anti-slop table names, and the only
 * place in the app that drew status that way. A dot for "still waiting" rather
 * than an icon: pending is the absence of an outcome, not an outcome.
 */
function StatusMark({ status, failed }) {
  const cls = "mt-1 size-3.5 shrink-0";
  if (status === "applied") return <Check className={`${cls} text-success`} aria-hidden="true" />;
  if (status === "blocked" || failed) return <X className={`${cls} text-muted-foreground`} aria-hidden="true" />;
  if (status === "rolled_back") return <RotateCcw className={`${cls} text-muted-foreground`} aria-hidden="true" />;
  return <span className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden="true" />;
}

/** API change-set response → SSE-card shape, preserving per-change flags the
 * API rows don't carry (destructive comes only from the SSE card). */
export function apiToCard(cs, prevCard) {
  const prevById = Object.fromEntries((prevCard?.changes || []).map((c) => [c.id, c]));
  return {
    change_set_id: cs.id,
    connector_type: cs.connector_type,
    account_id: cs.account_id,
    account_name: cs.account_name,
    title: cs.title,
    context: cs.context,
    status: cs.status,
    source: cs.source ?? prevCard?.source ?? "agent",
    applied_by: cs.applied_by ?? "",
    auto_apply_eligible: cs.auto_apply_eligible ?? prevCard?.auto_apply_eligible ?? false,
    approved_at: cs.approved_at ?? prevCard?.approved_at ?? null,
    applied_at: cs.applied_at ?? prevCard?.applied_at ?? null,
    updated_at: cs.updated_at ?? prevCard?.updated_at ?? null,
    changes: (cs.changes || []).map((c) => ({
      id: c.id,
      op_type: c.op_type,
      summary: c.summary || "",
      status: c.status || "",
      diff: c.preview?.diff || "",
      warnings: c.preview?.warnings || [],
      guardrail_violations: c.guardrail_violations || [],
      drifted: !!c.drift,
      preview_error: c.preview?.error || "",
      destructive: prevById[c.id]?.destructive ?? false,
    })),
  };
}

// The set's state, in words a person would use, with the one colour it earns.
// Descriptors, rendered with `i18n._` — a module-level `t` is fixed at load.
const SET_STATUS = {
  proposed: { label: msg`Waiting for you`, className: "bg-warning/10 text-warning" },
  // Approved and not applied: the apply never ran, or failed before it began.
  approved: { label: msg`Approved, not applied yet`, className: "bg-info/10 text-info" },
  applying: { label: msg`Applying…`, className: "bg-info/10 text-info" },
  applied: { label: msg`Applied`, className: "bg-success/10 text-success" },
  partial: { label: msg`Partly applied`, className: "bg-warning/10 text-warning" },
  failed: { label: msg`Failed`, className: "bg-destructive/10 text-destructive" },
  rejected: { label: msg`Rejected`, className: "bg-muted text-muted-foreground" },
  rolled_back: { label: msg`Rolled back`, className: "bg-muted text-muted-foreground" },
};

/** One line under a change: an icon and the reason, in the muted voice. The
 * icon is the only colour, so the eye lands on the text, not the alarm. */
function Note({ icon: Icon, tone, children }) {
  return (
    <p className="mt-0.5 flex items-start gap-1.5 text-xs text-muted-foreground">
      <Icon className={`mt-px size-3 shrink-0 ${tone}`} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** Inline review card for a staged change set the agent proposed. Reversible,
 * allowlisted, guardrail-clean sets may arrive already auto-applied (assisted
 * or auto autonomy — the allowlist is the same at both); everything else waits
 * here for Approve & apply. Destructive changes are flagged and always wait. */
export default function ChangeSetCard({ changeSet: initial, api = EXECUTION_API }) {
  const { t, i18n } = useLingui();
  const [cs, setCs] = useState(initial);
  const [busy, setBusy] = useState("");
  // The click that did not land: { action, conflict }. Part of the card's
  // state until the next click, not a line that comes and goes.
  const [failure, setFailure] = useState(null);

  // A later SSE upsert (e.g. rollback via agent tool) replaces the card data.
  useEffect(() => setCs(initial), [initial]);

  // The card arrives as it was when the agent proposed it, whether live or
  // rebuilt from the transcript. The change set row is the truth: a decision
  // made on this card before a reload, or on /execute, only shows if we ask.
  const id = initial?.change_set_id;
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    // Deferred so a synchronous throw (no API base, as in /preview) lands in the catch.
    Promise.resolve()
      .then(() => api.get(id))
      // A row with no status is not a change set (a proxy's empty answer, an
      // older API): keep the stored card rather than throw on its badge.
      .then((row) => { if (live && row?.status) setCs((prev) => apiToCard(row, prev)); })
      .catch(() => {}); // keep the stored card: a stale badge beats an error in the transcript
    return () => { live = false; };
  }, [id, api]);

  if (!cs) return null;
  const changes = cs.changes || [];
  const autoApplied = cs.applied_by === "auto";
  const canReview = cs.status === "proposed";
  // Approved but never applied (the apply request failed): one click finishes it.
  const canApply = cs.status === "approved";
  const canRollback = ["applied", "partial"].includes(cs.status);
  const blocked = changes.filter((c) => c.status === "blocked" || c.preview_error).length;
  const total = changes.length;
  const ready = total - blocked;
  // Proposed, and not one change a click could approve. Sets like this were
  // stored before the backend began handing them back to the agent
  // (service/execution NothingApprovable); they are not waiting on anyone.
  const dead = canReview && ready === 0;
  // An unknown status falls through as the raw enum: it is not copy we wrote.
  const setStatus = dead
    ? { label: t`Can’t be applied`, className: "bg-muted text-muted-foreground" }
    : autoApplied && cs.status === "applied"
      ? { label: t`Applied automatically`, className: SET_STATUS.applied.className }
      : SET_STATUS[cs.status]
        ? { label: i18n._(SET_STATUS[cs.status].label), className: SET_STATUS[cs.status].className }
        : { label: cs.status.replace("_", " "), className: "bg-muted text-muted-foreground" };
  // The person's own act on this card, said as theirs. An approve or a reject
  // is the one thing in a thread only a human can do, so it reads as a line of
  // its own rather than a badge that quietly changed colour.
  const decision =
    cs.status === "rejected"
      ? { declined: true, text: t`You rejected this`, at: cs.updated_at }
      : cs.applied_by === "user"
        ? { declined: false, text: t`You approved this`, at: cs.applied_at || cs.approved_at }
        : null;
  // The product's own name where there is one: titleCase made "gtm" into "Gtm".
  const connectorName = CONNECTOR_NAMES[cs.connector_type]
    ? i18n._(CONNECTOR_NAMES[cs.connector_type])
    : cs.connector_type ? titleCase(cs.connector_type) : "";
  const where = [connectorName, cs.account_name || cs.account_id]
    .filter(Boolean)
    .join(" · ");

  const run = async (action, fn) => {
    setBusy(action);
    setFailure(null);
    try {
      const result = await fn();
      setCs((prev) => apiToCard(result, prev));
    } catch (err) {
      setFailure({ action, conflict: err?.status === HTTP_CONFLICT });
      // Where the row stands now is the card's state, whatever the click
      // hoped for: an approve that went through before the apply failed, a
      // set somebody already decided. No answer leaves the card as it was,
      // under the strip that says the click did not land.
      try {
        const row = await api.get(cs.change_set_id);
        if (row?.status) setCs((prev) => apiToCard(row, prev));
      } catch {
        // Unreachable: the strip already says to try again.
      }
    } finally {
      setBusy("");
    }
  };

  const onApprove = () =>
    run("approve", async () => {
      if (cs.status === "proposed") await api.approve(cs.change_set_id);
      return api.apply(cs.change_set_id);
    });
  const onReject = () => run("reject", () => api.reject(cs.change_set_id));
  const onRollback = () => run("rollback", () => api.rollback(cs.change_set_id));
  const retry = (action) => failure?.action === action && !failure.conflict;

  return (
    // @container: the card sits in a chat column, so its own width decides.
    // Below @sm (a phone) each badge moves off the side of its words: the
    // status above the title, "destructive" under its change. Beside them
    // they left the title three words a line. The columns stretch, so the
    // words take the card's width and a long one-line `where` truncates
    // instead of widening its block past the card's edge.
    <div className="@container my-2 max-w-md overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-start gap-3 p-4">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-brand"
          aria-hidden="true"
        >
          <Zap className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 @sm:flex-row @sm:gap-3">
          <div className="min-w-0 @sm:flex-1">
            <p className="text-sm font-semibold leading-snug">{cs.title}</p>
            {where && <p className="mt-0.5 truncate text-xs text-muted-foreground">{where}</p>}
          </div>
          <Badge className={`order-first shrink-0 self-start @sm:order-none ${setStatus.className}`}>{setStatus.label}</Badge>
        </div>
      </div>

      {cs.context && (
        <p className="px-4 pb-4 text-xs leading-relaxed text-muted-foreground">{cs.context}</p>
      )}

      <ul className="divide-y divide-border/60 border-t border-border/60">
        {changes.map((c) => {
          const held = c.status === "blocked" || c.preview_error;
          const previewError = c.preview_error;
          return (
            <li key={c.id} className="flex items-start gap-3 px-4 py-3">
              <StatusMark status={c.status} failed={!!c.preview_error} />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 @sm:flex-row @sm:gap-3">
              <div className="min-w-0 @sm:flex-1">
                <p className={`text-sm leading-snug ${held ? "text-muted-foreground" : ""}`}>
                  {c.diff || c.summary || c.op_type}
                </p>
                {(c.warnings || []).map((w, j) => (
                  <Note key={j} icon={TriangleAlert} tone="text-warning">{w}</Note>
                ))}
                {(c.guardrail_violations || []).map((v, j) => (
                  <Note key={j} icon={Ban} tone="text-muted-foreground">{v}</Note>
                ))}
                {c.drifted && (
                  <Note icon={Ban} tone="text-muted-foreground">
                    <Trans>Changed in the account after you approved it, so it was not applied. Ask for a fresh proposal.</Trans>
                  </Note>
                )}
                {previewError && (
                  <Note icon={Ban} tone="text-destructive"><Trans>Preview failed: {previewError}</Trans></Note>
                )}
              </div>
              {c.destructive && (
                <Badge variant="outline" className="shrink-0 self-start text-muted-foreground">
                  <Trans>destructive</Trans>
                </Badge>
              )}
              </div>
            </li>
          );
        })}
      </ul>

      {decision && <DecisionLine declined={decision.declined} at={decision.at}>{decision.text}</DecisionLine>}

      {/* Decided elsewhere is news, not a fault: nothing is left to retry, so
          it is said in the quiet voice. Only a click that can be tried again
          spends the red. */}
      {failure && (
        <p
          role="alert"
          className={`flex items-start gap-2 border-t px-4 py-2.5 text-xs ${
            failure.conflict ? "border-border/60 text-muted-foreground" : "border-destructive/30 bg-destructive/5 text-destructive"
          }`}
        >
          {failure.conflict ? (
            <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {failure.conflict ? (
              <Trans>This was already decided somewhere else. The card now shows where it stands.</Trans>
            ) : (
              <Trans>That didn’t go through. Check your connection and try again.</Trans>
            )}
          </span>
        </p>
      )}

      {(canReview || canApply || canRollback) && (
        <div className="flex items-center gap-2 border-t border-border/60 px-4 py-3">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            {dead ? (
              <Trans>None of these changes can go ahead, so there’s nothing to approve. Ask Duct to try again.</Trans>
            ) : canReview && blocked > 0 ? (
              <Trans>
                {ready} of {total} will apply ·{" "}
                <Plural value={blocked} one="# needs a person" other="# need a person" />
              </Trans>
            ) : canReview && changes.some((c) => c.destructive) ? (
              <Trans>Includes a change that always waits for you. It can be rolled back from here.</Trans>
            ) : (
              ""
            )}
          </p>
          {(canReview || canApply) && (
            <Button size="sm" variant="ghost" onClick={onReject} disabled={!!busy}>
              {busy === "reject" ? <Trans>Rejecting…</Trans> : retry("reject") ? <Trans>Try again</Trans> : <Trans>Reject</Trans>}
            </Button>
          )}
          {/* A set with nothing to approve gets no Approve at all: a button
              that is there and off still reads as a decision to make. */}
          {(canReview || canApply) && !dead && (
            <Button size="sm" onClick={onApprove} disabled={!!busy}>
              {busy === "approve" ? (
                <Trans>Applying…</Trans>
              ) : retry("approve") ? (
                <Trans>Try again</Trans>
              ) : canApply ? (
                <Trans>Apply</Trans>
              ) : (
                <Trans>Approve & apply</Trans>
              )}
            </Button>
          )}
          {canRollback && (
            <Button size="sm" variant="outline" onClick={onRollback} disabled={!!busy}>
              {busy === "rollback" ? (
                <Trans>Rolling back…</Trans>
              ) : retry("rollback") ? (
                <Trans>Try again</Trans>
              ) : (
                <><RotateCcw aria-hidden="true" /> <Trans>Roll back</Trans></>
              )}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
