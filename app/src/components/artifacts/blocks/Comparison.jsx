"use client";

import { Trans } from "@lingui/react/macro";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { CardFrame } from "./ReportParts";

const TONE = { good: "text-success", bad: "text-destructive", neutral: "text-muted-foreground" };

function OptionHeader({ side, winner }) {
  if (!side?.label) return null;
  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-lg border px-3.5 py-2.5",
        winner ? "border-primary/40 bg-primary/5" : "border-border bg-muted/30",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{side.label}</p>
        {(winner || side.badge) && (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium",
              winner ? "bg-brand text-brand-foreground" : "bg-muted text-muted-foreground",
            )}
          >
            {winner && <Check className="size-3" aria-hidden />}
            {side.badge || <Trans>Ahead</Trans>}
          </span>
        )}
      </div>
      {side.summary && <p className="text-xs text-muted-foreground">{side.summary}</p>}
    </div>
  );
}

/**
 * Two options, periods, or creatives compared side by side.
 */
export default function Comparison({ block }) {
  const left = block.left || {};
  const right = block.right || {};
  const rows = Array.isArray(block.rows) ? block.rows : [];
  if (!left.label && !right.label && rows.length === 0) return null;

  return (
    <CardFrame block={block}>
      <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
        <OptionHeader side={left} winner={block.winner === "left"} />
        <OptionHeader side={right} winner={block.winner === "right"} />
      </div>
      {rows.length > 0 && (
        <ul className="divide-y divide-border/60">
          {rows.map((row, i) => (
            <li
              key={`${row.label}-${i}`}
              className="grid grid-cols-1 gap-1.5 py-2.5 text-sm @md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] @md:items-baseline @md:gap-3"
            >
              <span className="font-medium text-foreground">{row.label}</span>
              <span className="tabular-nums text-muted-foreground @md:text-foreground">
                <span className="mr-1.5 text-xs text-muted-foreground @md:hidden">{left.label}:</span>
                {row.left ?? "–"}
              </span>
              <span className="tabular-nums text-muted-foreground @md:text-foreground">
                <span className="mr-1.5 text-xs text-muted-foreground @md:hidden">{right.label}:</span>
                {row.right ?? "–"}
              </span>
              {row.delta ? (
                <span className={cn("text-xs font-medium tabular-nums @md:text-right", TONE[row.tone] || TONE.neutral)}>
                  {row.delta}
                </span>
              ) : (
                <span className="hidden @md:block" aria-hidden />
              )}
            </li>
          ))}
        </ul>
      )}
    </CardFrame>
  );
}
