"use client";

import { useEffect, useMemo, useState } from "react";
import { PenLine, Wrench } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import Summary from "@/components/artifacts/blocks/Summary";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { formatNumber } from "@/lib/format";
import { withFramePolicy } from "@/lib/framePolicy";
import { DraftForm, DraftState, draftFigures, draftVerdict, pageHasBody, staticPage } from "@/lib/reportDraft";
import { cn } from "@/lib/utils";

// The height a page is given until it says its own (PageView's opening
// height), so the stored report takes the box the draft held.
const PAGE_HEIGHT = "h-[40rem]";

/**
 * A report the agent is writing, as the frame it is about to become
 * (lib/reportDraft.js): the verdict in the report's headline style the
 * moment it exists, a line saying what is happening, then the body.
 *
 * - A page streams as itself, static: the prefix so far, every script
 *   dropped, in a frame that allows none and under the frame policy. Two
 *   frames take turns, so each new prefix loads behind the one on screen
 *   and the reader never sees a blank between them.
 * - An app shows the figures its run holds so far, then its shape in
 *   skeleton; it is compiled once stored, where its files are whole.
 * - Sections, or a body not begun, are a skeleton of a report's shape.
 *
 * A designed piece (`artboard`) has no verdict to wait for, so it has no
 * headline of Duct's over it.
 *
 * A refused draft keeps what it showed and says how many lines are being
 * fixed. No spinner: the skeleton's sheen is the only motion, and it stops
 * under reduced motion (styles/skeleton.css).
 */
export default function DraftView({ draft, className }) {
  const verdict = draftVerdict(draft);
  const run = draft.run || {};
  return (
    <div className={cn("flex flex-col gap-5", className)}>
      {draft.artboard ? null : verdict ? (
        <Summary block={{ verdict, summary: typeof run.summary === "string" ? run.summary : "", window: run.window }} />
      ) : (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-4 w-1/2 rounded" />
        </div>
      )}
      <DraftStatus draft={draft} />
      <DraftBodyOf draft={draft} />
    </div>
  );
}

function DraftStatus({ draft }) {
  const fixing = draft.state === DraftState.FIXING;
  const Icon = fixing ? Wrench : PenLine;
  const app = draft.form === DraftForm.APP;
  let line;
  if (fixing) line = <Plural value={draft.problems || 1} one="Fixing # line" other="Fixing # lines" />;
  else if (draft.state === DraftState.STORED) line = <Trans>Saved</Trans>;
  else if (draft.state === DraftState.CHECKING) line = <Trans>Checking it</Trans>;
  else if (draft.artboard) line = <Trans>Drawing it</Trans>;
  else if (app) line = <Trans>Building the app</Trans>;
  else line = <Trans>Writing the report</Trans>;
  return (
    // Polite and short: the chat's live region already says the agent is
    // working, so this speaks only when the state changes.
    <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{line}</span>
    </p>
  );
}

function DraftBodyOf({ draft }) {
  if (draft.form === DraftForm.PAGE && pageHasBody(draft.page)) {
    return <StaticPage html={draft.page} title={draft.title} />;
  }
  if (draft.form === DraftForm.APP) return <AppSketch run={draft.run} />;
  return <ReportSkeleton />;
}

/** A report's shape: a row of figures, a chart, a few lines. */
function ReportSkeleton() {
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-5", PAGE_HEIGHT)}>
      <div className="grid grid-cols-3 gap-3">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
      <Skeleton className="h-48" />
      <SkeletonText lines={4} />
    </div>
  );
}

/** An app's figures as its run arrives, over the shape of its first screen. */
function AppSketch({ run }) {
  const { i18n } = useLingui();
  const figures = useMemo(() => draftFigures(run), [run]);
  return (
    <div className={cn("flex flex-col gap-4", PAGE_HEIGHT)}>
      {figures.length > 0 ? (
        <dl className="grid grid-cols-2 gap-3 @xl:grid-cols-3">
          {figures.map((f) => (
            <div key={f.key} className="flex flex-col gap-0.5 rounded-xl border border-border px-3 py-2.5">
              <dt className="truncate text-xs text-muted-foreground">{f.label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{formatNumber(f.value, { locale: i18n.locale })}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className="grid grid-cols-3 gap-3">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      )}
      <div className="flex gap-2">
        <Skeleton className="h-9 w-28" />
        <Skeleton className="h-9 w-28" />
      </div>
      <Skeleton className="min-h-0 flex-1" aria-hidden="true" />
    </div>
  );
}

/**
 * A page as far as it is written, inert (`staticPage`): no scripts allowed
 * and the frame policy on. Each new prefix loads in the frame behind and
 * takes the front once it has, so the page grows rather than flashes.
 */
function StaticPage({ html, title }) {
  const doc = useMemo(() => withFramePolicy(staticPage(html)), [html]);
  // Two slots; `front` is the one on screen, the other loads the next prefix.
  const [slots, setSlots] = useState(() => [doc, ""]);
  const [front, setFront] = useState(0);
  useEffect(() => {
    setSlots((prev) => {
      if (prev[front] === doc) return prev;
      const next = prev.slice();
      next[1 - front] = doc;
      return next;
    });
  }, [doc, front]);
  return (
    <div className={cn("relative overflow-hidden rounded-xl border border-border bg-white", PAGE_HEIGHT)}>
      {slots.map((srcDoc, i) =>
        srcDoc ? (
          <iframe
            key={i}
            title={i === front ? title : ""}
            aria-hidden={i === front ? undefined : true}
            srcDoc={srcDoc}
            // Nothing allowed: a page half written is markup and styles only.
            sandbox=""
            tabIndex={i === front ? undefined : -1}
            onLoad={() => {
              if (i !== front && slots[i] === srcDoc) setFront(i);
            }}
            className={cn("absolute inset-0 size-full border-0", i === front ? "opacity-100" : "pointer-events-none opacity-0")}
            style={{ colorScheme: "light" }}
          />
        ) : null,
      )}
    </div>
  );
}
