"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowDown } from "lucide-react";
import { formatNumber, formatPercent } from "@/lib/format";
import { funnelSteps } from "@/lib/reportStory";
import { cn } from "@/lib/utils";
import { CardFrame } from "./ReportParts";

/**
 * Sequential stages of a funnel, in declared order (never re-sorted), showing
 * each stage's count, share of entry, and step-to-step conversion rate.
 */
export default function Funnel({ block }) {
  const { i18n } = useLingui();
  const steps = funnelSteps(block.items);
  if (steps.length === 0) return null;
  const rate = block.unit === "%";
  const marked = Boolean(block.highlight) && steps.some((s) => s.label === block.highlight);
  const fmtPct = (ratio) => formatPercent(ratio, { locale: i18n.locale, digits: ratio < 0.1 ? 1 : 0 });

  return (
    <CardFrame block={block}>
      <ol className="flex flex-col gap-2.5">
        {steps.map((step, i) => {
          const accent = !marked || step.label === block.highlight;
          return (
            <li
              key={`${step.label}-${i}`}
              data-highlight={marked && accent ? step.label : undefined}
              className="flex flex-col gap-1.5"
            >
              {step.ofPrev != null && (
                <div className="flex items-center gap-1.5 pl-1 text-xs text-muted-foreground tabular-nums">
                  <ArrowDown className="size-3 shrink-0" aria-hidden />
                  <span>
                    <Trans>{fmtPct(step.ofPrev)} from previous step</Trans>
                  </span>
                  {step.drop != null && step.drop > 0 && (
                    <span className="text-muted-foreground">
                      <Trans>({fmtPct(step.drop)} drop)</Trans>
                    </span>
                  )}
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{i + 1}.</span>
                  <span className="min-w-0">
                    <span className={cn("font-medium", marked && accent && "font-semibold text-brand")}>
                      {step.label}
                    </span>
                    {step.sub && <span className="block text-xs text-muted-foreground">{step.sub}</span>}
                  </span>
                </span>
                <span className={cn("shrink-0 text-right tabular-nums", marked && accent && "font-semibold")}>
                  {formatNumber(step.value, { locale: i18n.locale })}
                  {block.unit && <span className="text-muted-foreground">{rate ? "%" : ` ${block.unit}`}</span>}
                  {!rate && step.ofFirst != null && i > 0 && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{fmtPct(step.ofFirst)}</span>
                  )}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-muted" aria-hidden>
                <div
                  className={cn("h-2.5 rounded-full transition-[width]", accent ? "bg-primary" : "bg-muted-foreground/45")}
                  style={{ width: `${step.widthPct.toFixed(1)}%` }}
                />
              </div>
            </li>
          );
        })}
      </ol>
    </CardFrame>
  );
}
