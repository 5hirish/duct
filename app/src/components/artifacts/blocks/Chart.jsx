"use client";

import { useId } from "react";
import { useLingui } from "@lingui/react/macro";
import { chartEmphasis, multiSeriesChart } from "@/lib/reportStory";
import { compactNumber, formatDate, formatNumber } from "@/lib/format";
import { CardFrame } from "./ReportParts";

const W = 600;
const H = 180;
const SERIES_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
// Distinct stroke patterns alongside color so adjacent series stay distinguishable in greyscale (WCAG 1.4.1).
const SERIES_DASHES = [undefined, "6 3", "2 2", "8 3 2 3", "10 3"];

function MultiSeriesChart({ block }) {
  const { i18n } = useLingui();
  const x = block.spec?.encoding?.x?.field || "date";
  const { series, top, floor, startDate, endDate, marks } = multiSeriesChart(
    block.series,
    { marks: block.marks },
    x,
  );
  if (!series.length) return null;
  const locale = i18n.locale;
  const unit = block.unit || "";
  const py = (v) => 6 + (1 - (v - floor) / (top - floor || 1)) * (H - 6);
  const pct = (v) => `${(v * 100).toFixed(2)}%`;
  const hang = (at) => (at > 0.45 ? { right: `calc(100% - ${pct(at)} + 0.375rem)` } : { left: `calc(${pct(at)} + 0.375rem)` });
  const day = (d) => formatDate(d, { withYear: false, locale });
  const label = `${block.title || ""}: ${series
    .map((s) => {
      const first = s.points[0];
      const last = s.points[s.points.length - 1];
      return `${s.label}: ${formatNumber(first.value, { locale })} ${unit} to ${formatNumber(last.value, { locale })} ${unit}`.trim();
    })
    .join("; ")}${marks.map((m) => `; ${m.label}`).join("")}`;

  return (
    <CardFrame block={block}>
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
        {series.map((s, idx) => {
          const color = SERIES_COLORS[idx % SERIES_COLORS.length];
          const dash = SERIES_DASHES[idx % SERIES_DASHES.length];
          const lastVal = s.points[s.points.length - 1]?.value;
          return (
            <li key={s.id} className="inline-flex items-center gap-1.5">
              <svg width="16" height="6" viewBox="0 0 16 6" aria-hidden>
                <line x1="0" y1="3" x2="16" y2="3" stroke={color} strokeWidth="2.5" strokeDasharray={dash} strokeLinecap="round" />
              </svg>
              <span className="font-medium text-foreground">{s.label}</span>
              <span className="text-muted-foreground tabular-nums">
                {formatNumber(lastVal, { locale })}
                {unit ? ` ${unit}` : ""}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2">
        <div className="flex w-9 shrink-0 flex-col justify-between text-right text-2xs text-muted-foreground tabular-nums" aria-hidden>
          <span>{compactNumber(Math.round(top))}</span>
          <span>{compactNumber(Math.round(floor))}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className={marks.length ? "relative mt-6 h-44" : "relative h-44"} role="img" aria-label={label}>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block size-full overflow-visible" aria-hidden>
              {series.map((s, idx) => {
                const color = SERIES_COLORS[idx % SERIES_COLORS.length];
                const dash = SERIES_DASHES[idx % SERIES_DASHES.length];
                const d = s.points
                  .map((p, k) => `${k ? "L" : "M"}${(s.xs[k] * W).toFixed(1)} ${py(p.value).toFixed(1)}`)
                  .join(" ");
                return (
                  <path
                    key={s.id}
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeWidth="2"
                    strokeDasharray={dash}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
              {marks.map((m) => (
                <line
                  key={`${m.date}-${m.label}`}
                  x1={m.at * W}
                  x2={m.at * W}
                  y1={-24}
                  y2={H}
                  stroke="var(--primary)"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            {marks.map((m) => (
              <span key={`${m.date}-${m.label}`} className="absolute -top-6 whitespace-nowrap text-xs font-medium text-brand" style={hang(m.at)}>
                {m.label}
              </span>
            ))}
            {series.map((s, idx) => {
              const lastIdx = s.points.length - 1;
              const lastVal = s.points[lastIdx]?.value;
              const color = SERIES_COLORS[idx % SERIES_COLORS.length];
              return (
                <span
                  key={s.id}
                  className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card"
                  style={{ left: pct(s.xs[lastIdx]), top: pct(py(lastVal) / H), backgroundColor: color }}
                />
              );
            })}
          </div>
          <div className="mt-1.5 flex justify-between border-t border-border pt-1.5 text-xs text-muted-foreground">
            <span>{day(startDate)}</span>
            <span>{day(endDate)}</span>
          </div>
        </div>
      </div>
    </CardFrame>
  );
}

/**
 * One or more series over time, as lines.
 *
 * Single-series renders from `block.data` (`points`), preserving highlight +
 * event emphasis. Multi-series renders from `block.series` (`[{ label, points }]`)
 * with shared Y bounds, union timestamps, and distinct `--chart-1..5` + dash patterns.
 */
export default function Chart({ block }) {
  const { i18n } = useLingui();
  const gradient = useId();
  if (Array.isArray(block.series) && block.series.length > 0) {
    return <MultiSeriesChart block={block} />;
  }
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
