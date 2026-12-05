"use client";

import { useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { formatNumber, formatPercent } from "@/lib/format";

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
 */
export default function BarList({ block }) {
  const { i18n } = useLingui();
  const items = (Array.isArray(block.items) ? block.items : []).filter((i) => typeof i?.value === "number");
  if (items.length === 0) return null;
  const top = Math.max(...items.map((i) => i.value), 0) || 1;
  const total = items.reduce((sum, i) => sum + i.value, 0);
  const base = block.compare === "first" ? items[0].value : block.compare === "total" ? total : 0;
  const share = (v) => (base > 0 ? formatPercent(v / base, { locale: i18n.locale, digits: v / base < 0.1 ? 1 : 0 }) : "");
  return (
    <Card className="gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h2 className="text-sm font-semibold">{block.title}</h2>
        {block.source && <p className="text-xs text-muted-foreground">{block.source}</p>}
      </div>
      <ol className="flex flex-col gap-3">
        {items.map((item, i) => (
          <li key={`${item.label}-${i}`} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="font-medium">{item.label}</span>
                {item.sub && <span className="block text-xs text-muted-foreground">{item.sub}</span>}
              </span>
              <span className="shrink-0 text-right tabular-nums">
                {formatNumber(item.value, { locale: i18n.locale })}
                {block.unit && <span className="text-muted-foreground"> {block.unit}</span>}
                {base > 0 && <span className="ml-2 text-xs text-muted-foreground">{share(item.value)}</span>}
              </span>
            </div>
            <div className="h-2 rounded-full bg-muted" aria-hidden>
              <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(1, (item.value / top) * 100).toFixed(1)}%` }} />
            </div>
          </li>
        ))}
      </ol>
      {block.note && <p className="text-xs text-muted-foreground">{block.note}</p>}
    </Card>
  );
}
