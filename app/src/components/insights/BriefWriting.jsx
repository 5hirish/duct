"use client";

/**
 * An HTML brief while it is being written: its title, the section the agent
 * is on, and the page's shape in skeleton.
 *
 * The pane used to print the markup as it streamed: a screen of `<div
 * class="kpi-grid">` where the document was about to be, which told a
 * marketer nothing and looked like a fault (review, 2026-12-08). An HTML page
 * cannot be shown half-written the way markdown can, because half a document
 * is unclosed tags. So this says what is true and readable now: the title
 * once its heading has closed, "Writing the brief · <section>" as each
 * section's heading lands, and the loaded page's own anatomy underneath, so
 * the finished brief swaps texture for words rather than popping in.
 *
 * A markdown brief still streams as itself; this is for HTML only. The
 * workspace's pane and the canvas's frame both draw it.
 */

import { useMemo, useRef } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { writingProgress } from "@/lib/brief";
import { cn } from "@/lib/utils";

// How far back each scan starts, so a heading split across two chunks is
// still read whole. A heading is a line, not a paragraph.
const HEADING_OVERLAP = 512;

/**
 * The title and the current section of a stream that only grows.
 *
 * Reads the new tail of each chunk rather than the whole text again: the
 * pane re-renders on every chunk, and a scan of everything so far on each
 * one is the cost .agents/rules/app-agent-workspaces.md warns a streaming
 * pane off.
 */
function useWritingProgress(html) {
  const seen = useRef({ length: 0, title: "", section: "" });
  return useMemo(() => {
    const prev = seen.current;
    // A shorter text is a new brief, not more of the last one.
    const grew = html.length >= prev.length;
    const base = grew ? prev : { title: "", section: "" };
    const found = writingProgress(html.slice(grew ? Math.max(0, prev.length - HEADING_OVERLAP) : 0));
    const next = {
      length: html.length,
      title: base.title || found.title,
      section: found.section || base.section,
    };
    seen.current = next;
    return next;
  }, [html]);
}

/** `html` is the brief so far. The heading is the document's own first one;
 *  the brief's name is already on the strip above the pane. */
export default function BriefWriting({ html = "", className = "" }) {
  const { t } = useLingui();
  const progress = useWritingProgress(html);
  const heading = progress.title;
  const section = progress.section;
  return (
    <div className={cn("flex flex-col gap-5", className)}>
      <div className="flex flex-col gap-2.5">
        {heading ? (
          <h2 className="text-xl font-semibold tracking-tight text-pretty">{heading}</h2>
        ) : (
          <Skeleton className="h-6 w-1/2" />
        )}
        {/* Not a live region: the chat's live region already announces that
            the agent is working, and a section name per heading would talk
            over the person. */}
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-3" />
          <span>{section ? <Trans>Writing the brief · {section}</Trans> : <Trans>Writing the brief</Trans>}</span>
        </p>
      </div>
      <div role="status" aria-label={t`Writing the brief`} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-3.5 w-full rounded" />
          <Skeleton className="h-3.5 w-11/12 rounded" />
          <Skeleton className="h-3.5 w-4/5 rounded" />
          <Skeleton className="h-3.5 w-1/2 rounded" />
        </div>
        <Skeleton className="h-32" />
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-3.5 w-full rounded" />
          <Skeleton className="h-3.5 w-11/12 rounded" />
          <Skeleton className="h-3.5 w-1/2 rounded" />
        </div>
      </div>
    </div>
  );
}
