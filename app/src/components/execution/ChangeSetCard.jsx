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
 * spent once per row at most and the words carry the rest.
 *
 * The second version still asked for thirteen things to be read to make one
 * decision (review, 2026-12-08): a status pill, the held change said three
 * times (a cross, a ban line and "1 needs a person"), "destructive", which is
 * an engineer's word, and a card that stayed full height after the decision
 * to say one thing. So the card now has two shapes:
 *
 *   waiting   The title, why, and only the changes a click will make. A
 *             change that always asks is marked "always asks you". The
 *             button says what it does: "Approve 2 changes". A change that
 *             cannot go ahead is not in the list: it is one muted line under
 *             the buttons, "Left out: …", with its reason in full.
 *   decided   One block: a mark, the title, and what happened ("2 changes
 *             applied · You approved this 4 min ago"). The changes are behind
 *             "Show changes"; Roll back stays where it was. A set that only
 *             partly applied opens its changes itself.
 *
 * Nothing the safety rules above ask for is dropped by this, only moved: the
 * flag is on its change, the reasons are in the strip, word for word.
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
import { Ban, Check, Info, RotateCcw, TriangleAlert, X } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  approveChangeSet,
  applyChangeSet,
  getChangeSet,
  rejectChangeSet,
  rollbackChangeSet,
} from "@/lib/executionApi";
import { relativeTime, titleCase } from "@/lib/format";
import { CONNECTOR_NAMES } from "@/components/connections/logos";
import { CardStrip, TranscriptCard } from "@/components/workspace/Transcript";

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
  // The dot sits in the same box the glyphs fill, so every mark is on one line.
  return (
    <span className={`${cls} flex items-center justify-center`} aria-hidden="true">
      <span className="size-1.5 rounded-full bg-muted-foreground/50" />
    </span>
  );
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

/** Held back: by a rule, a missing permission, drift, or a preview that failed. */
function isHeld(change) {
  return change.status === "blocked" || !!change.preview_error;
}

/** A change as a sentence: what the preview found it would do, else the
 *  agent's own line, else its operation in words. Never a raw identifier. */
function changeText(change) {
  return change.diff || change.summary || String(change.op_type || "").replace(/_/g, " ");
}

/** Why a change did not go ahead, each reason in full: the card exists so
 *  that nothing a rule stopped is summarised away. Takes `i18n` and writes
 *  with `msg`: a `t` handed to a plain function is not the macro and
 *  translates nothing (app/AGENTS.md, "Interface language"). */
function heldReasons(change, i18n) {
  const reasons = [...(change.guardrail_violations || [])];
  if (change.drifted) {
    reasons.push(i18n._(msg`Changed in the account after you approved it, so it was not applied. Ask for a fresh proposal.`));
  }
  const previewError = change.preview_error;
  if (previewError) reasons.push(i18n._(msg`Preview failed: ${previewError}`));
  return reasons;
}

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
  const { i18n } = useLingui();
  const [cs, setCs] = useState(initial);
  const [busy, setBusy] = useState("");
  // The click that did not land: { action, conflict }. Part of the card's
  // state until the next click, not a line that comes and goes.
  const [failure, setFailure] = useState(null);
  // A decided card keeps its changes behind a button.
  const [listOpen, setListOpen] = useState(false);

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
  const proposed = cs.status === "proposed";
  // Approved but never applied (the apply request failed): one click finishes it.
  const canApply = cs.status === "approved";
  const canRollback = ["applied", "partial"].includes(cs.status);
  // What a click will make, and what it will not. A held change is said once,
  // in the strip under the card, never as a struck-out row among the others.
  const going = changes.filter((c) => !isHeld(c));
  const leftOut = changes.filter(isHeld);
  // Proposed, and not one change a click could approve. Sets like this were
  // stored before the backend began handing them back to the agent
  // (service/execution NothingApprovable); they are not waiting on anyone.
  const dead = proposed && going.length === 0;
  const waiting = (proposed && !dead) || canApply || cs.status === "applying";
  const appliedCount = changes.filter((c) => c.status === "applied").length;
  const total = changes.length;
  const goingCount = going.length;
  // A partial or failed apply is news the person has to read, so its changes
  // are open; a clean outcome keeps them behind "Show changes".
  const troubled = ["partial", "failed"].includes(cs.status);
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

  const when = (at) => (at ? relativeTime(at, { locale: i18n.locale }) : "");
  const appliedWhen = when(cs.applied_at || cs.approved_at);
  const decidedWhen = when(cs.updated_at);
  // What happened, in one line, and the mark that goes with it. The person's
  // own act is said as theirs: an approve or a reject is the one thing in a
  // thread only a human does.
  const outcome = dead
    ? {
        icon: Ban,
        tone: "text-muted-foreground",
        text: <Trans>Can’t be applied: none of these changes can go ahead, so there’s nothing to approve. Ask Duct to try again.</Trans>,
      }
    : cs.status === "applied"
      ? {
          icon: Check,
          tone: "text-success",
          text: (
            <>
              {autoApplied ? (
                <Plural value={appliedCount} one="# change applied automatically" other="# changes applied automatically" />
              ) : (
                <Plural value={appliedCount} one="# change applied" other="# changes applied" />
              )}
              {cs.applied_by === "user" ? (
                <> · <Trans>You approved this {appliedWhen}</Trans></>
              ) : (
                appliedWhen && <> · {appliedWhen}</>
              )}
            </>
          ),
        }
      : cs.status === "partial"
        ? { icon: TriangleAlert, tone: "text-warning", text: <Trans>{appliedCount} of {total} changes applied</Trans> }
        : cs.status === "failed"
          ? { icon: TriangleAlert, tone: "text-destructive", text: <Trans>Couldn’t be applied. Nothing was changed.</Trans> }
          : cs.status === "rejected"
            ? {
                icon: X,
                tone: "text-muted-foreground",
                quiet: true,
                text: decidedWhen ? (
                  <Trans>You rejected this {decidedWhen}. Nothing was changed.</Trans>
                ) : (
                  <Trans>You rejected this. Nothing was changed.</Trans>
                ),
              }
            : cs.status === "rolled_back"
              ? { icon: RotateCcw, tone: "text-muted-foreground", text: <Trans>Rolled back {decidedWhen}</Trans> }
              : null;
  const OutcomeIcon = outcome?.icon;
  const showList = waiting || (outcome ? troubled || listOpen : true);
  // A decided card lists every change with how it ended; a waiting one only
  // what the click will make.
  const listed = waiting ? going : changes;
  const hasActions = waiting || dead || canRollback || (outcome && !troubled && cs.status !== "rejected");

  return (
    // @container: the card sits in a chat column, so its own width decides.
    // Below @sm (a phone) the "always asks you" flag moves under its change;
    // beside it, it left the sentence three words a line.
    <TranscriptCard className="@container">
      <div className="flex items-start gap-3 p-4">
        {OutcomeIcon && <OutcomeIcon className={`mt-0.5 size-4 shrink-0 ${outcome.tone}`} aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          <p className={`text-sm leading-snug ${outcome?.quiet ? "text-muted-foreground" : "font-semibold"}`}>{cs.title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {outcome ? outcome.text : canApply ? <Trans>{where} · Approved, not applied yet</Trans> : where}
          </p>
          {/* Why, in the agent's words: what the decision turns on. A record
              of a decision already made does not need it again. */}
          {waiting && cs.context && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{cs.context}</p>}
        </div>
      </div>

      {showList && listed.length > 0 && (
        <ul className="divide-y divide-border/60 border-t border-border/60">
          {listed.map((c) => (
            <li key={c.id} className="flex items-start gap-3 px-4 py-3">
              <StatusMark status={waiting ? "" : c.status} failed={!waiting && !!c.preview_error} />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 @sm:flex-row @sm:gap-3">
                <div className="min-w-0 @sm:flex-1">
                  <p className={`text-sm leading-snug ${!waiting && isHeld(c) ? "text-muted-foreground" : ""}`}>{changeText(c)}</p>
                  {(c.warnings || []).map((w, j) => (
                    <Note key={j} icon={TriangleAlert} tone="text-warning">{w}</Note>
                  ))}
                  {!waiting && heldReasons(c, i18n).map((reason, j) => (
                    <Note key={`h${j}`} icon={Ban} tone="text-muted-foreground">{reason}</Note>
                  ))}
                </div>
                {waiting && c.destructive && (
                  // What the flag means for the person: no setting makes this
                  // one apply without them.
                  <Badge variant="outline" className="shrink-0 self-start text-muted-foreground">
                    <Trans>always asks you</Trans>
                  </Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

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

      {hasActions && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 px-4 py-3">
          {outcome && !troubled && cs.status !== "rejected" && (
            <Button size="sm" variant="ghost" onClick={() => setListOpen((x) => !x)} aria-expanded={listOpen}>
              {listOpen ? <Trans>Hide changes</Trans> : <Trans>Show changes</Trans>}
            </Button>
          )}
          {(waiting || dead) && (
            <Button size="sm" variant="ghost" onClick={onReject} disabled={!!busy}>
              {busy === "reject" ? (
                <Trans>Rejecting…</Trans>
              ) : retry("reject") ? (
                <Trans>Try again</Trans>
              ) : dead ? (
                <Trans>Dismiss</Trans>
              ) : (
                <Trans>Reject</Trans>
              )}
            </Button>
          )}
          {/* A set with nothing to approve gets no Approve at all: a button
              that is there and off still reads as a decision to make. The
              label says what the click does, so no line has to. */}
          {waiting && (
            <Button size="sm" onClick={onApprove} disabled={!!busy || cs.status === "applying"}>
              {busy === "approve" || cs.status === "applying" ? (
                <Trans>Applying…</Trans>
              ) : retry("approve") ? (
                <Trans>Try again</Trans>
              ) : canApply ? (
                <Plural value={goingCount} one="Apply # change" other="Apply # changes" />
              ) : (
                <Plural value={goingCount} one="Approve # change" other="Approve # changes" />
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

      {/* What a click will not do, and did not: one line each, with the reason
          in full. Shown while the set waits and once it is applied; a decided
          card's own list already carries it when open. */}
      {(waiting || (cs.status === "applied" && !listOpen)) &&
        leftOut.map((c) => (
          <CardStrip key={c.id} icon={Ban}>
            <Trans>Left out:</Trans> {changeText(c)}
            {heldReasons(c, i18n).map((reason, j) => (
              <span key={j}> · {reason}</span>
            ))}
          </CardStrip>
        ))}
    </TranscriptCard>
  );
}
