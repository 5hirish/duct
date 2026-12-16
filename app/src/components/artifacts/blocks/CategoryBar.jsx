"use client";

import { useLingui } from "@lingui/react/macro";
import { formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CardFrame } from "./ReportParts";

const SERIES_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
const TONE_COLOR = {
  good: "var(--success)",
  warning: "var(--warning)",
  bad: "var(--destructive)",
  neutral: "var(--muted-foreground)",
};

/**
 * Parts of a whole as one segmented horizontal bar with an aligned legend
 * (inspired by Tremor's CategoryBar, bound to Duct's chart & semantic tokens).
 */
export default function CategoryBar({ block }) {
  const { i18n } = useLingui();
  const items = (Array.isArray(block.items) ? block.items : []).filter(
    (item) => typeof item?.value === "number" && Number.isFinite(item.value) && item.value >= 0,
  );
  const total = items.reduce((sum, item) => sum + item.value, 0);
  if (items.length === 0 || total <= 0) return null;

  const rate = block.unit === "%";
  const marked = Boolean(block.highlight) && items.some((item) => item.label === block.highlight);
  const colorOf = (item, idx) => {
    if (marked && item.label !== block.highlight) return "var(--muted-foreground)";
    return TONE_COLOR[item.tone] || SERIES_COLORS[idx % SERIES_COLORS.length];
  };

  return (
    <CardFrame block={block}>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={block.title || undefined}>
        {items.map((item, idx) => {
          const share = (item.value / total) * 100;
          if (share <= 0) return null;
          const dimmed = marked && item.label !== block.highlight;
          return (
            <div
              key={`${item.label}-${idx}`}
              data-highlight={marked && !dimmed ? item.label : undefined}
              title={`${item.label}: ${formatNumber(item.value, { locale: i18n.locale })}${block.unit ? (rate ? "%" : ` ${block.unit}`) : ""}`}
              style={{
                width: `${share.toFixed(2)}%`,
                backgroundColor: colorOf(item, idx),
                opacity: dimmed ? 0.35 : 1,
              }}
              className="h-full border-r border-card last:border-r-0"
            />
          );
        })}
      </div>
      <ul className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm @sm:grid-cols-2 @xl:grid-cols-3">
        {items.map((item, idx) => {
          const share = item.value / total;
          const accent = !marked || item.label === block.highlight;
          return (
            <li key={`${item.label}-${idx}`} className="flex items-baseline justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: colorOf(item, idx), opacity: accent ? 1 : 0.4 }}
                  aria-hidden
                />
                <span className={cn("truncate font-medium", marked && accent && "font-semibold text-brand")}>
                  {item.label}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {formatNumber(item.value, { locale: i18n.locale })}
                {block.unit ? (rate ? "%" : ` ${block.unit}`) : ""}
                {!rate && (
                  <span className="ml-1.5">
                    ({formatPercent(share, { locale: i18n.locale, digits: share < 0.1 ? 1 : 0 })})
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </CardFrame>
  );
}
