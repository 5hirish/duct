"use client";

import { useId } from "react";
import { useLingui } from "@lingui/react/macro";
import { chartEmphasis } from "@/lib/reportStory";
import { compactNumber, formatDate, formatNumber } from "@/lib/format";
import { CardFrame } from "./ReportParts";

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
 *
 * A line can say its point (#791). `marks` are events drawn on it, a dashed
 * rule and its label ("Tax guide drops, 28 Nov"); `highlight` is the one
 * point the title names, "last" or a date, labelled with its value. With
 * either, the line goes grey and only what the title is about keeps the
 * accent: the stretch from the first event on, and the highlighted point.
 * With neither it is drawn as it always was, so an older report reads the same.
 */
export default function Chart({ block }) {
  const { i18n } = useLingui();
  const gradient = useId();
  const rows = Array.isArray(block.data) ? block.data : [];
  const x = block.spec?.encoding?.x?.field || "date";
  const y = block.spec?.encoding?.y?.field || "value";
  const points = rows.filter((r) => typeof r?.[y] === "number" && Number.isFinite(r[y]));
  if (points.length < 2) return null;
  const locale = i18n.locale;
  const values = points.map((r) => r[y]);
  const top = Math.max(...values);
  const low = Math.min(...values);
  // The floor sits a little under the lowest value, never at zero by habit:
  // a line pressed flat against the top of its box hides the change it is for.
  const floor = Math.max(0, low - (top - low) * 0.25);
  const { xs, highlight, marks, from, emphasised } = chartEmphasis(points, { highlight: block.highlight, marks: block.marks }, x);
  const px = (i) => xs[i] * W;
  const py = (v) => 6 + (1 - (v - floor) / (top - floor || 1)) * (H - 6);
  const path = (list) => list.map(([i, v], k) => `${k ? "L" : "M"}${px(i).toFixed(1)} ${py(v).toFixed(1)}`).join(" ");
  const all = points.map((r, i) => [i, r[y]]);
  const line = path(all);
  const accentLine = from >= 0 ? path(all.slice(from)) : "";
  const last = points.length - 1;
  const dot = highlight >= 0 ? highlight : emphasised ? -1 : last;
  const day = (r) => formatDate(r[x], { withYear: false, locale });
  const unit = block.unit || "";
  const label = `${block.title}: ${formatNumber(values[0], { locale })} ${unit} on ${day(points[0])}, ${formatNumber(values[last], { locale })} on ${day(points[last])}${marks.map((m) => `; ${m.label}`).join("")}`;
  const pct = (v) => `${(v * 100).toFixed(2)}%`;
  // A label past the middle hangs to the left of what it names, so a long
  // one never runs off a phone-width card.
  const hang = (at) => (at > 0.45 ? { right: `calc(100% - ${pct(at)} + 0.375rem)` } : { left: `calc(${pct(at)} + 0.375rem)` });
  return (
    <CardFrame block={block}>
      <div className="flex gap-2">
        <div className="flex w-9 shrink-0 flex-col justify-between text-right text-2xs text-muted-foreground tabular-nums" aria-hidden>
          <span>{compactNumber(Math.round(top))}</span>
          <span>{compactNumber(Math.round(floor))}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div
            className={emphasised && marks.length ? "relative mt-6 h-44" : "relative h-44"}
            role="img"
            aria-label={label}
            // The point the title names, for whoever checks the chart says it (the QA camera).
            data-highlight={highlight >= 0 ? `${formatNumber(values[highlight], { locale })}${unit ? ` ${unit}` : ""}` : undefined}
          >
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block size-full overflow-visible" aria-hidden>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor="var(--primary)" stopOpacity="0.18" />
                  <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {!emphasised && <path d={`${line} L${W} ${H} L0 ${H} Z`} fill={`url(#${gradient})`} />}
              <path
                d={line}
                fill="none"
                stroke={emphasised ? "var(--muted-foreground)" : "var(--primary)"}
                strokeOpacity={emphasised ? 0.55 : 1}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              {marks.map((m) => (
                <line key={`${m.date}-${m.label}`} x1={m.at * W} x2={m.at * W} y1={-24} y2={H} stroke="var(--primary)" strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              ))}
              {accentLine && <path d={accentLine} fill="none" stroke="var(--primary)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
            </svg>
            {marks.map((m) => (
              <span key={`${m.date}-${m.label}`} className="absolute -top-6 whitespace-nowrap text-xs font-medium text-brand" style={hang(m.at)}>
                {m.label}
              </span>
            ))}
            {dot >= 0 && (
              <span
                className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card"
                style={{ left: pct(xs[dot]), top: pct(py(values[dot]) / H) }}
              />
            )}
            {highlight >= 0 && (
              <span
                className="absolute -translate-y-full whitespace-nowrap rounded-md bg-card px-1 text-xs font-semibold text-brand tabular-nums"
                style={{ top: `calc(${pct(py(values[highlight]) / H)} - 0.5rem)`, ...hang(xs[highlight]) }}
              >
                {formatNumber(values[highlight], { locale })}{unit ? ` ${unit}` : ""}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex justify-between border-t border-border pt-1.5 text-xs text-muted-foreground">
            <span>{day(points[0])}</span>
            <span>{day(points[last])}</span>
          </div>
        </div>
      </div>
    </CardFrame>
  );
}
