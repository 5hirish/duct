"use client";

import { useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { TileGrid } from "@/components/ui/page";
import { formatDelta } from "@/lib/format";
import { sharedSource } from "@/lib/reportStory";

/** "+34%" from the two figures, or nothing when either is missing or there was nothing before. */
function change(kpi, locale) {
  const { now, before } = kpi;
  if (typeof now !== "number" || typeof before !== "number" || before <= 0) return "";
  // To the whole percent: "+34%" beside a verdict that says 34, not "+34.1%".
  return formatDelta(Math.round(((now - before) / before) * 100) / 100, { locale });
}

const TONE = { good: "text-success", bad: "text-destructive", neutral: "text-muted-foreground" };

/**
 * A report's headline numbers, up to six: each a number as the report wrote
 * it, what it moved by, and where it came from. The number is a string on
 * purpose ("4,210", "2.3%"): how a figure is written is the report's call,
 * and the app does not round or re-format what a person will quote.
 *
 * The change is the one thing the app works out. A run that gives `now` and
 * `before` as numbers gets its percentage from here, ahead of the words the
 * report wrote beside it ("3,140 in September"), because a percentage is a
 * sum and a run quotes what a source returned. With neither, the words stand
 * alone: a rate or a position, where a percentage of the change would mislead.
 *
 * Where every number came from the same tool, that is said once under the
 * row rather than on each card: six cards each saying "Google Analytics 4"
 * is one line read six times.
 */
export default function KpiStrip({ block }) {
  const { i18n } = useLingui();
  const items = block.items || [];
  if (items.length === 0) return null;
  const shared = sharedSource(items);
  return (
    <section className="flex flex-col gap-3">
      {block.title && <h2 className="text-sm font-semibold">{block.title}</h2>}
      {/* Two across on a phone: five numbers stacked are a screen of scrolling
          before the first chart. Each tile holds one short figure, so it can
          be narrower than a tile of words. */}
      <TileGrid className="grid-cols-[repeat(auto-fit,minmax(min(9.5rem,45%),1fr))]">
        {items.map((kpi, i) => (
          <Card key={`${kpi.label}-${i}`} variant="quiet" size="sm" className="gap-0.5">
            <p className="text-xs font-medium text-muted-foreground">{kpi.label}</p>
            <p className="text-2xl font-semibold tabular-nums">{kpi.value}</p>
            {(change(kpi, i18n.locale) || kpi.delta) && (
              <p className={`text-xs tabular-nums ${TONE[kpi.tone] || TONE.neutral}`}>
                {[change(kpi, i18n.locale), kpi.delta].filter(Boolean).join(" · ")}
              </p>
            )}
            {kpi.source && !shared && <p className="text-xs text-muted-foreground">{kpi.source}</p>}
          </Card>
        ))}
      </TileGrid>
      {shared && <p className="text-xs text-muted-foreground">{shared}</p>}
    </section>
  );
}
