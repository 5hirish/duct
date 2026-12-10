"use client";

/**
 * The review sheet on /execute: one change set, read in full, decided here.
 *
 * It replaced a drawer that read like a log (review, 2026-12-09): the
 * operation id under every change, the diff in a code font, two JSON boxes
 * per change, and a status pill on each change that contradicted the set's.
 * A rejected set still said "Awaiting review" on its changes, because a
 * reject moves the set's status and not theirs. The rules now:
 *
 *   - Title first, one line of where and when under it.
 *   - One status, the set's, in one slot: a coloured line once something has
 *     happened, and nothing while it waits, because then the buttons are the
 *     status. A change never shows a status of its own beyond a mark.
 *   - The changes before the reasons. Each shows its fact as a picture where
 *     today's preview data allows (lib/changeSets.js `changeVisual`): now →
 *     after, or the first keywords and "+N more".
 *   - "Why Duct suggests it" sits below, muted: its figures are the model's,
 *     the chips above are read from the account.
 *   - One "Technical details" for the whole sheet: ids, raw diffs, snapshots
 *     and raw errors. Nothing the old drawer showed is gone, only moved.
 *   - The whole row is the target (44px), and on a phone the buttons are full
 *     width and 44px tall.
 *
 * The chat's card (ChangeSetCard) says the same things in a smaller space;
 * the per-change rules both read are in lib/changeSets.js.
 */

import { useEffect, useId, useState } from "react";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Ban, Check, ChevronRight, Info, RotateCcw, TriangleAlert, X, ArrowRight } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { LOGOS, connectorLabel } from "@/components/connections/logos";
import {
  allReversible,
  cardChange,
  changeTitle,
  changeVisual,
  heldReasons,
  isApprovable,
} from "@/lib/changeSets";
import { formatNumber, relativeTime, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";

// Google's status words and GA4's key-event flag, as a person says them.
const VALUE_WORDS = {
  enabled: msg`Running`,
  paused: msg`Paused`,
  removed: msg`Removed`,
  key_event: msg`Key event`,
  not_key_event: msg`Not a key event`,
};

// The heading over the list, by where the set stands.
const LIST_HEADING = {
  approved: msg`Changes`,
  applying: msg`Changes`,
  applied: msg`What changed`,
  partial: msg`What changed`,
  failed: msg`What it tried to change`,
  rejected: msg`What it would have changed`,
  rolled_back: msg`What was rolled back`,
};

// The 44px floor for a touch target, as the row's own minimum height.
const ROW = "min-h-11";

/** A set that is proposed and has not one change a click could approve. */
export function nothingApprovable(cs) {
  return cs.status === "proposed" && !(cs.changes || []).some((c) => isApprovable(cardChange(c)));
}

function Chip({ strong = false, children }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-1.5 py-0.5 text-xs",
        strong ? "border-transparent bg-secondary font-medium text-foreground" : "text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function SideWords({ value }) {
  const { i18n } = useLingui();
  if (value.code) return VALUE_WORDS[value.code] ? i18n._(VALUE_WORDS[value.code]) : titleCase(value.code);
  if (value.amount != null) {
    const amount = formatNumber(value.amount, { locale: i18n.locale });
    return <Trans>{amount} a day</Trans>;
  }
  return value.text;
}

/** The change's fact, drawn: now → after, or the first terms and the rest. */
function ChangeVisual({ visual, settled }) {
  if (visual.kind === "terms") {
    const more = visual.more;
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {visual.terms.map((term) => (
          <Chip key={term}>{term}</Chip>
        ))}
        {more > 0 && (
          <span className="text-xs text-muted-foreground">
            <Trans>+{more} more</Trans>
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <Chip>
        <SideWords value={visual.before} />
      </Chip>
      <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      <Chip strong={!settled}>
        <SideWords value={visual.after} />
      </Chip>
    </div>
  );
}

/** The mark a decided set puts on each change. Waiting rows have a checkbox. */
function Mark({ change }) {
  const cls = "mt-0.5 size-4 shrink-0";
  if (change.status === "applied") return <Check className={`${cls} text-success`} aria-hidden="true" />;
  if (change.status === "blocked" || change.preview_error) return <Ban className={`${cls} text-muted-foreground`} aria-hidden="true" />;
  if (change.status === "failed" || change.apply_error) return <X className={`${cls} text-muted-foreground`} aria-hidden="true" />;
  if (change.status === "rolled_back") return <RotateCcw className={`${cls} text-muted-foreground`} aria-hidden="true" />;
  return (
    <span className={`${cls} flex items-center justify-center`} aria-hidden="true">
      <span className="size-1.5 rounded-full bg-muted-foreground/50" />
    </span>
  );
}

function Line({ icon: Icon, tone, children }) {
  return (
    <p className="mt-1.5 flex items-start gap-1.5 text-xs text-muted-foreground">
      <Icon className={`mt-px size-3 shrink-0 ${tone}`} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

function ChangeRow({ change, selectable = false, checked = false, onToggle, muted = false, settled = false, reasons = [] }) {
  const id = useId();
  const visual = changeVisual(change);
  const title = changeTitle(change);
  // The diff as words when there is no picture of it and the title is not
  // already the diff: never in a code font, never as JSON.
  const words = !visual && change.diff && change.diff !== title ? change.diff : "";
  const body = (
    <div className="min-w-0 flex-1">
      <p className={cn("text-sm font-medium leading-snug", muted && "text-muted-foreground")}>{title}</p>
      {visual && <ChangeVisual visual={visual} settled={settled} />}
      {words && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{words}</p>}
      {!settled && (change.warnings || []).map((w) => (
        <Line key={w} icon={TriangleAlert} tone="text-warning">{w}</Line>
      ))}
      {reasons.map((r) => (
        <p key={r} className="mt-1.5 text-xs text-muted-foreground">{r}</p>
      ))}
    </div>
  );
  if (selectable) {
    return (
      <li>
        <label
          htmlFor={id}
          className={cn("flex cursor-pointer items-start gap-3 rounded-lg px-3 py-3 transition-colors hover:bg-muted/50", ROW)}
        >
          <Checkbox id={id} checked={checked} onCheckedChange={onToggle} className="mt-0.5" />
          {body}
        </label>
      </li>
    );
  }
  return (
    <li className={cn("flex items-start gap-3 px-3 py-3", ROW)}>
      <Mark change={change} />
      {body}
    </li>
  );
}

function Group({ label, children }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="px-3 text-xs text-muted-foreground">{label}</h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

const BANNER_TONE = {
  success: "bg-success/10",
  muted: "bg-muted",
  warn: "bg-warning/10",
};

function Banner({ icon: Icon, iconTone, tone, children }) {
  return (
    <div className="px-3">
      <div role="status" className={cn("flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm", BANNER_TONE[tone])}>
        <Icon className={cn("mt-0.5 size-4 shrink-0", iconTone)} aria-hidden="true" />
        <p className="min-w-0">{children}</p>
      </div>
    </div>
  );
}

function Json({ value }) {
  if (value == null || (typeof value === "object" && Object.keys(value).length === 0)) return null;
  return (
    <pre className="mt-1 overflow-x-auto rounded-md bg-muted/50 px-2 py-1.5 font-mono text-xs leading-relaxed">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

/** Everything an engineer needs and a reviewer does not: one disclosure. */
function TechnicalDetails({ cs }) {
  return (
    <details className="group px-3">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3 transition-transform group-open:rotate-90" aria-hidden="true" />
        <Trans>Technical details</Trans>
      </summary>
      <div className="flex flex-col gap-4 pb-2 text-xs">
        <p className="font-mono text-muted-foreground">
          {cs.id} · {cs.connector_type} · {cs.account_id} · {cs.status}
          {cs.applied_by ? ` · ${cs.applied_by}` : ""}
        </p>
        {(cs.changes || []).map((c) => {
          const error = [c.preview?.error, c.result?.error, c.result?.rollback_error].filter(Boolean).join("\n");
          return (
            <div key={c.id} className="min-w-0">
              <p className="font-mono text-foreground">
                {c.op_type} · {c.status}
              </p>
              <Json value={c.preview?.diff} />
              <Json value={error} />
              <Json value={{ target: c.target, payload: c.payload }} />
              <Json value={c.current} />
              <Json value={c.result} />
              <Json value={c.rollback_result} />
            </div>
          );
        })}
      </div>
    </details>
  );
}

// On a phone (the footer narrower than @md) the buttons share the width and
// stand 44px tall; wider, they are the sheet's usual small buttons.
const FOOT_BUTTON = "h-11 flex-1 @md:h-8 @md:flex-none";

/**
 * The review sheet. `cs` is the API row; `ops` maps op_type to its /ops row
 * (label, destructive, supports_rollback). `onAction(action, cs, opts)` is
 * the page's: approve (with `changeIds` for a subset), reject, apply,
 * rollback; apply and rollback go through its confirm dialog.
 */
export default function ChangeSetSheet({ cs, ops = {}, busy = false, onClose, onAction, projectName = "" }) {
  const { i18n } = useLingui();
  const [selected, setSelected] = useState(() => new Set());
  const changes = (cs?.changes || []).map((c) => cardChange(c));
  const approvableIds = changes.filter(isApprovable).map((c) => c.id).join(",");
  // Every approvable change starts ticked; a new set, or the same set moved
  // on, starts again.
  useEffect(() => {
    setSelected(new Set(approvableIds ? approvableIds.split(",") : []));
  }, [cs?.id, cs?.status, approvableIds]);

  if (!cs) return null;

  const status = cs.status;
  const approvable = changes.filter(isApprovable);
  const leftOut = changes.filter((c) => !isApprovable(c));
  const dead = status === "proposed" && approvable.length === 0;
  const waiting = status === "proposed" && !dead;
  const chosen = approvable.filter((c) => selected.has(c.id));
  const chosenCount = chosen.length;
  const allChosen = chosenCount === approvable.length;
  const appliedChanges = changes.filter((c) => c.status === "applied");
  const appliedCount = appliedChanges.length;
  const total = changes.length;

  const connector = connectorLabel(i18n, cs.connector_type);
  const account = cs.account_name || cs.account_id;
  const created = relativeTime(cs.created_at, { fallbackAfterDays: 7, locale: i18n.locale });
  const decidedAt = relativeTime(cs.applied_at || cs.updated_at, { fallbackAfterDays: 7, locale: i18n.locale });
  const where = [connector, account, projectName, created].filter(Boolean).join(" · ");

  const toggle = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const banner = dead ? (
    <Banner icon={TriangleAlert} iconTone="text-warning" tone="warn">
      <Trans>This can’t be applied: none of its changes can go ahead. Ask Duct in chat to suggest it again.</Trans>
    </Banner>
  ) : status === "approved" ? (
    <Banner icon={Info} iconTone="text-muted-foreground" tone="muted">
      <Trans>You approved this. It hasn’t been applied yet.</Trans>
    </Banner>
  ) : status === "applying" ? (
    <Banner icon={Spinner} iconTone="text-muted-foreground" tone="muted">
      <Trans>Applying changes…</Trans>
    </Banner>
  ) : status === "applied" ? (
    <Banner icon={Check} iconTone="text-success" tone="success">
      {cs.applied_by === "auto" ? <Trans>Applied automatically {decidedAt}.</Trans> : <Trans>Applied {decidedAt}.</Trans>}
    </Banner>
  ) : status === "partial" ? (
    <Banner icon={TriangleAlert} iconTone="text-warning" tone="warn">
      <Trans>{appliedCount} of {total} changes applied. The ones that weren’t say why below.</Trans>
    </Banner>
  ) : status === "failed" ? (
    <Banner icon={TriangleAlert} iconTone="text-warning" tone="warn">
      <Trans>Couldn’t be applied. Nothing was changed.</Trans>
    </Banner>
  ) : status === "rejected" ? (
    <Banner icon={X} iconTone="text-muted-foreground" tone="muted">
      <Trans>You rejected this {decidedAt}. Nothing was changed.</Trans>
    </Banner>
  ) : status === "rolled_back" ? (
    // The person's own act, so the quiet voice: nothing here is wrong.
    <Banner icon={RotateCcw} iconTone="text-muted-foreground" tone="muted">
      <Trans>Rolled back {decidedAt}. Your account is as it was before.</Trans>
    </Banner>
  ) : null;

  // A settled list (nothing left to choose) draws its "after" quietly.
  const settled = !waiting && !["approved", "applying"].includes(status);
  const list = waiting ? (
    <>
      <Group label={<Plural value={approvable.length} one="# change" other="# changes" />}>
        {approvable.map((c) => (
          <ChangeRow key={c.id} change={c} selectable checked={selected.has(c.id)} onToggle={() => toggle(c.id)} />
        ))}
      </Group>
      {leftOut.length > 0 && (
        <Group label={<Trans>Not included</Trans>}>
          {leftOut.map((c) => (
            <ChangeRow key={c.id} change={c} muted settled reasons={heldReasons(c, i18n, { plain: true })} />
          ))}
        </Group>
      )}
    </>
  ) : (
    <Group label={dead ? <Trans>What it would change</Trans> : i18n._(LIST_HEADING[status] || LIST_HEADING.approved)}>
      {changes.map((c) => {
        const reasons = heldReasons(c, i18n, { plain: true });
        if (c.apply_error) reasons.push(i18n._(msg`Couldn’t apply this one. Technical details has the error.`));
        if (c.rollback_error) reasons.push(i18n._(msg`Couldn’t roll this one back. Technical details has the error.`));
        return (
          <ChangeRow
            key={c.id}
            change={c}
            settled={settled}
            muted={dead || (settled && c.status !== "applied")}
            reasons={reasons}
          />
        );
      })}
    </Group>
  );

  // The worry right before a commit is "can I undo this": say so only when
  // every change it would make can be put back.
  const undoNote = (subset) =>
    allReversible(subset, ops) ? (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <RotateCcw className="size-3.5 shrink-0" aria-hidden="true" />
        <Trans>You can roll these back afterwards.</Trans>
      </p>
    ) : null;

  const approvedChanges = changes.filter((c) => c.status === "approved");
  let note = null;
  let actions = null;
  if (waiting) {
    note = undoNote(chosen);
    actions = (
      <>
        <Button size="sm" variant="ghost" className={FOOT_BUTTON} disabled={busy} onClick={() => onAction("reject", cs)}>
          <Trans>Reject</Trans>
        </Button>
        <Button
          size="sm"
          className={FOOT_BUTTON}
          disabled={busy || chosenCount === 0}
          onClick={() => onAction("approve", cs, { changeIds: allChosen ? null : chosen.map((c) => c.id) })}
        >
          <Plural value={chosenCount} one="Approve # change" other="Approve # changes" />
        </Button>
      </>
    );
  } else if (status === "approved") {
    const count = approvedChanges.length;
    note = undoNote(approvedChanges);
    actions = (
      <>
        <Button size="sm" variant="ghost" className={FOOT_BUTTON} disabled={busy} onClick={() => onAction("reject", cs)}>
          <Trans>Reject</Trans>
        </Button>
        <Button size="sm" className={FOOT_BUTTON} disabled={busy} onClick={() => onAction("apply", cs)}>
          <Plural value={count} one="Apply # change" other="Apply # changes" />
        </Button>
      </>
    );
  } else if (status === "applied" || status === "partial") {
    note = allReversible(appliedChanges, ops) ? (
      <p className="text-xs text-muted-foreground">
        <Trans>Rolling back puts these back the way they were.</Trans>
      </p>
    ) : null;
    actions = (
      <Button size="sm" variant="outline" className={FOOT_BUTTON} disabled={busy} onClick={() => onAction("rollback", cs)}>
        <RotateCcw aria-hidden="true" /> <Trans>Roll back</Trans>
      </Button>
    );
  } else if (dead) {
    // A dismiss is a reject: it clears the set from what waits on anyone.
    actions = (
      <Button size="sm" variant="outline" className={FOOT_BUTTON} disabled={busy} onClick={() => onAction("reject", cs)}>
        <Trans>Dismiss</Trans>
      </Button>
    );
  }

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="gap-0 outline-none data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
        // Focus the sheet, not its first control: Radix would otherwise land
        // on the first checkbox and draw its ring before anyone has pressed a
        // key, which reads as a choice already being made.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          e.currentTarget?.focus?.();
        }}
      >
        <SheetHeader className="flex-row items-start gap-3 p-6 pr-14">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background [&_img]:size-5 [&_svg]:size-5"
            aria-hidden
          >
            {LOGOS[cs.connector_type]}
          </span>
          <div className="min-w-0 flex-1">
            <SheetTitle className="text-base font-semibold leading-snug">{cs.title}</SheetTitle>
            <SheetDescription className="mt-0.5 text-xs">{where}</SheetDescription>
          </div>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4">
          {banner}
          {list}
          {cs.context && (
            <section className="flex flex-col gap-1 px-3">
              <h3 className="text-xs text-muted-foreground">
                <Trans>Why Duct suggests it</Trans>
              </h3>
              <p className="measure text-sm leading-relaxed text-muted-foreground">{cs.context}</p>
            </section>
          )}
          <TechnicalDetails cs={cs} />
        </div>

        {actions && (
          <div className="@container border-t px-6 py-4">
            <div className="flex flex-col gap-3 @md:flex-row @md:items-center">
              {note && <div className="min-w-0 @md:flex-1">{note}</div>}
              <div className={cn("flex gap-2", !note && "@md:ml-auto")}>{actions}</div>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
