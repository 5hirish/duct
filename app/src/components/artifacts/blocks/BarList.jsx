"use client";

import { useLingui } from "@lingui/react/macro";
import { formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CardFrame } from "./ReportParts";

/**
 * A ranking: a few things and how much of something each had, largest
 * first, as bars a reader compares at a glance. Channels by sessions, posts
 * by views, the steps of a funnel.
 *
 * Bars and not a chart library: at most ten rows, and a row is a label, a
 * number and a bar the width of its share of the largest. The label wraps
 * rather than clips, because it is the post title or the funnel step a
 * person is looking for; `sub` (a post's platform) sits under it.
 *
 * `compare` is the one sum the app does on a ranking, so the run never has
 * to write one:
 *   total  each value as a share of all of them ("Views by platform")
 *   first  each as a share of the first ("Signup funnel": of the visitors,
 *          how many reached each step)
 * A share is left out when the unit is "%": a share of a list of rates
 * (1.5% of 7.5%) is a sum that means nothing.
 *
 * `highlight` names the one bar the section's title is about (#791): it
 * keeps the accent and every other bar goes grey. With none, every bar is
 * the accent, as a report stored before highlights drew them.
 */
export default function BarList({ block }) {
  const { i18n } = useLingui();
  const items = (Array.isArray(block.items) ? block.items : []).filter((i) => typeof i?.value === "number");
  if (items.length === 0) return null;
  const top = Math.max(...items.map((i) => i.value), 0) || 1;
  const total = items.reduce((sum, i) => sum + i.value, 0);
  const rate = block.unit === "%";
  const base = rate ? 0 : block.compare === "first" ? items[0].value : block.compare === "total" ? total : 0;
  const share = (v) => (base > 0 ? formatPercent(v / base, { locale: i18n.locale, digits: v / base < 0.1 ? 1 : 0 }) : "");
  const marked = Boolean(block.highlight) && items.some((i) => i.label === block.highlight);
  return (
    <CardFrame block={block}>
      <ol className="flex flex-col gap-3">
        {items.map((item, i) => {
          const accent = !marked || item.label === block.highlight;
          return (
            <li key={`${item.label}-${i}`} data-highlight={marked && accent ? item.label : undefined} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <span className={cn("font-medium", marked && accent && "font-semibold text-brand")}>{item.label}</span>
                  {item.sub && <span className="block text-xs text-muted-foreground">{item.sub}</span>}
                </span>
                <span className={cn("shrink-0 text-right tabular-nums", marked && accent && "font-semibold")}>
                  {formatNumber(item.value, { locale: i18n.locale })}
                  {block.unit && <span className="text-muted-foreground">{rate ? "%" : ` ${block.unit}`}</span>}
                  {base > 0 && <span className="ml-2 text-xs font-normal text-muted-foreground">{share(item.value)}</span>}
                </span>
              </div>
              <div className="h-2 rounded-full bg-muted" aria-hidden>
                <div className={cn("h-2 rounded-full", accent ? "bg-primary" : "bg-muted-foreground/50")} style={{ width: `${Math.max(1, (item.value / top) * 100).toFixed(1)}%` }} />
              </div>
            </li>
          );
        })}
      </ol>
    </CardFrame>
  );
}
