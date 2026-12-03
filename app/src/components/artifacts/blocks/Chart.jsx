"use client";

import { useId } from "react";
import { useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { compactNumber, formatDate, formatNumber } from "@/lib/format";

const W = 600;
const H = 180;

/**
 * One series over time, as a line.
 *
 * The layout says what to draw in Vega-Lite's own words (`spec.mark`,
 * `spec.encoding.x.field`), a strict subset of it: a line, a date across and
 * a number up. It is drawn here as plain SVG with no chart library, because
 * a report loads with the screen it is on and one line does not need 100 kB
 * to draw. The path stretches with its card; the words beside it do not.
 *
 * What a library would add and this does not: a tooltip under the pointer.
 * The lowest, highest, first and last values are written out instead, and
 * the whole series is there for a screen reader as a sentence.
 */
export default function Chart({ block }) {
  const { i18n } = useLingui();
  const gradient = useId();
  const rows = Array.isArray(block.data) ? block.data : [];
  const x = block.spec?.encoding?.x?.field || "date";
  const y = block.spec?.encoding?.y?.field || "value";
  const points = rows.filter((r) => typeof r?.[y] === "number" && Number.isFinite(r[y]));
  if (points.length < 2) return null;
  const values = points.map((r) => r[y]);
  const top = Math.max(...values);
  const low = Math.min(...values);
  // The floor sits a little under the lowest value, never at zero by habit:
  // a line pressed flat against the top of its box hides the change it is for.
  const floor = Math.max(0, low - (top - low) * 0.25);
  const px = (i) => (i / (points.length - 1)) * W;
  const py = (v) => 6 + (1 - (v - floor) / (top - floor || 1)) * (H - 6);
  const line = points.map((r, i) => `${i ? "L" : "M"}${px(i).toFixed(1)} ${py(r[y]).toFixed(1)}`).join(" ");
  const last = points.length - 1;
  const day = (r) => formatDate(r[x], { withYear: false, locale: i18n.locale });
  const unit = block.unit || "";
  const label = `${block.title}: ${formatNumber(values[0], { locale: i18n.locale })} ${unit} on ${day(points[0])}, ${formatNumber(values[last], { locale: i18n.locale })} on ${day(points[last])}`;
  return (
    <Card className="gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h2 className="text-sm font-semibold">{block.title}</h2>
        {block.source && <p className="text-xs text-muted-foreground">{block.source}</p>}
      </div>
      <div className="flex gap-2">
        <div className="flex w-9 shrink-0 flex-col justify-between text-right text-2xs text-muted-foreground tabular-nums" aria-hidden>
          <span>{compactNumber(Math.round(top))}</span>
          <span>{compactNumber(Math.round(floor))}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative h-44" role="img" aria-label={label}>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block size-full overflow-visible" aria-hidden>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor="var(--primary)" stopOpacity="0.18" />
                  <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={`${line} L${W} ${H} L0 ${H} Z`} fill={`url(#${gradient})`} />
              <path d={line} fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
            <span
              className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card"
              style={{ left: "100%", top: `${((py(values[last]) / H) * 100).toFixed(2)}%` }}
            />
          </div>
          <div className="mt-1.5 flex justify-between border-t border-border pt-1.5 text-xs text-muted-foreground">
            <span>{day(points[0])}</span>
            <span>{day(points[last])}</span>
          </div>
        </div>
      </div>
      {block.note && <p className="text-xs text-muted-foreground">{block.note}</p>}
    </Card>
  );
}
