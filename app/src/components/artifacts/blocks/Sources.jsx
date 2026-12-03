"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Badge } from "@/components/ui/badge";

const STATUS = {
  read: { variant: "success", label: msg`read` },
  empty: { variant: "secondary", label: msg`nothing in the window` },
  failed: { variant: "destructive", label: msg`failed` },
  skipped: { variant: "secondary", label: msg`skipped` },
};

/**
 * Where a report's numbers came from, and what it could not check.
 *
 * This is the half of a report a dashboard cannot write: the sources it
 * read, the ones it could not, and the questions it had to leave. It is not
 * collapsed or hidden, because a number is only as good as this line.
 */
export default function Sources({ block }) {
  const { i18n } = useLingui();
  const sources = block.sources || [];
  const gaps = block.gaps || [];
  if (sources.length === 0 && gaps.length === 0 && !block.method) return null;
  return (
    <footer className="flex flex-col gap-3 border-t border-border/60 pt-4 text-xs text-muted-foreground">
      {gaps.length > 0 && (
        <div>
          <p className="font-medium text-foreground"><Trans>What could not be checked</Trans></p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {gaps.map((gap) => <li key={gap}>{gap}</li>)}
          </ul>
        </div>
      )}
      {sources.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-foreground"><Trans>Sources:</Trans></span>
          {sources.map((s) => {
            const status = STATUS[s.status] || STATUS.read;
            return (
              <Badge key={s.id} variant={status.variant} className="font-normal" title={s.note || undefined}>
                {s.label || s.id} · {i18n._(status.label)}
              </Badge>
            );
          })}
        </div>
      )}
      {block.method && (
        <details>
          <summary className="cursor-pointer font-medium text-foreground"><Trans>How this was computed</Trans></summary>
          <p className="mt-1 max-w-prose">{block.method}</p>
        </details>
      )}
    </footer>
  );
}
