"use client";

import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Badge } from "@/components/ui/badge";

// The status is a dot in its colour beside the word; the words are in the
// page's own ink. Green words on a green tint measured 4:1 at 12px on the QA
// camera (2026-12-12), under the 4.5 text that small needs.
const STATUS = {
  read: { dot: "bg-success", label: msg`read` },
  empty: { dot: "bg-muted-foreground", label: msg`nothing in the window` },
  failed: { dot: "bg-destructive", label: msg`failed` },
  skipped: { dot: "bg-muted-foreground", label: msg`skipped` },
};

/**
 * Where a report's numbers came from, and what it could not check.
 *
 * This is the half of a report a dashboard cannot write: the sources it
 * read, the ones it could not, and the questions it had to leave. It is not
 * collapsed or hidden, because a number is only as good as this line. The
 * one exception is `fold` (a report the agent designed): its list of what
 * could not be checked opens from its count, because six lines of caveats
 * under a report push the sources off the page for everyone who is not
 * checking a figure.
 */
export default function Sources({ block }) {
  const { i18n } = useLingui();
  const sources = block.sources || [];
  const gaps = block.gaps || [];
  if (sources.length === 0 && gaps.length === 0 && !block.method) return null;
  return (
    <footer className="flex flex-col gap-3 border-t border-border/60 pt-4 text-xs text-muted-foreground">
      {gaps.length > 0 && !block.fold && (
        <div>
          <p className="font-medium text-foreground"><Trans>What could not be checked</Trans></p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {gaps.map((gap) => <li key={gap}>{gap}</li>)}
          </ul>
        </div>
      )}
      {gaps.length > 0 && block.fold && (
        <details>
          <summary className="w-fit cursor-pointer py-3.5 font-medium text-foreground @4xl:py-1">
            <Plural value={gaps.length} one="# thing could not be checked" other="# things could not be checked" />
          </summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {gaps.map((gap) => <li key={gap}>{gap}</li>)}
          </ul>
        </details>
      )}
      {sources.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground"><Trans>Sources:</Trans></span>
          {sources.map((s) => {
            const status = STATUS[s.status] || STATUS.read;
            return (
              <Badge key={s.id} variant="outline" className="font-normal" title={s.note || undefined}>
                <span className={`size-1.5 rounded-full ${status.dot}`} aria-hidden />
                {s.label || s.id} · {i18n._(status.label)}
              </Badge>
            );
          })}
        </div>
      )}
      {block.method && (
        <details>
          <summary className="w-fit cursor-pointer py-3.5 font-medium text-foreground @4xl:py-1"><Trans>How this was computed</Trans></summary>
          <p className="mt-1 max-w-prose">{block.method}</p>
        </details>
      )}
    </footer>
  );
}
