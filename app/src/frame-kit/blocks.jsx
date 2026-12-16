// `duct/blocks`: Duct's report parts for an app the agent builds, bound to
// its run by path.
//
// An app gets its run as `data`; a block reads from it by a path
// (`rows="pages"`, `value="goal.value"`) and sorts, filters, limits and sums
// as it draws, so a number on screen is always one the run quotes or one
// worked out here, never a figure the model copied into its source. Each
// block holds the rules a reviewer kept finding broken in agent apps: 10 rows
// and "Show all", cards instead of a table on a phone, 44px targets, a
// name on every control, change shown by sign and arrow as well as colour.
//
// The run reaches a block through `RunProvider`, which Duct's glue puts
// around the app (lib/reactApp.js); its words (Show all, Sort by) come from
// the host in the reader's language (`host.strings`), with English when a
// frame is drawn alone. `doc` on each block is what the app skill's kit
// reference says about it (scripts/build-frame-kit.mjs writes it from these).

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { renderDiagram } from "./host";

const ENGLISH = { showAll: "Show all {n}", showFewer: "Show fewer", sortBy: "Sort by", total: "Total", caveats: "What this can't tell you", renderingDiagram: "Rendering diagram…" };
const OPEN_ROWS = 10;

const RunContext = createContext({ data: null, host: {} });

/** Puts the run and the host where every block can read them. */
export function RunProvider({ data, host = {}, children }) {
  const value = useMemo(() => ({ data, host }), [data, host]);
  return <RunContext.Provider value={value}>{children}</RunContext.Provider>;
}

/** The run, as the app's `data` prop has it. */
export function useRun() {
  return useContext(RunContext).data;
}

/** `{ theme, locale, strings }`, as the app's `host` prop has it. */
export function useHost() {
  return useContext(RunContext).host || {};
}

/** The value at `path` in `data` ("goal.value", "pages.0.query"), or undefined. */
export function pick(data, path) {
  if (typeof path !== "string") return path;
  return path.split(".").reduce((at, key) => (at == null ? undefined : at[key]), data);
}

const listOf = (value, data) => {
  const found = typeof value === "string" ? pick(data, value) : value;
  return Array.isArray(found) ? found : [];
};

/**
 * A value as the reader's locale writes it. `kind` is "number", "compact",
 * "percent" (0.12 is 12%), "currency" ("currency:EUR"), "delta" (a signed
 * number) or a function; text passes through.
 */
export function format(value, kind = "number", locale = "en") {
  if (typeof kind === "function") return kind(value);
  if (typeof value !== "number" || !Number.isFinite(value)) return value == null ? "" : String(value);
  const [name, code] = String(kind).split(":");
  const options = {
    number: { maximumFractionDigits: Math.abs(value) < 10 ? 2 : 0 },
    compact: { notation: "compact", maximumFractionDigits: 1 },
    percent: { style: "percent", maximumFractionDigits: 1 },
    currency: { style: "currency", currency: code || "USD", maximumFractionDigits: 0 },
    delta: { signDisplay: "exceptZero", maximumFractionDigits: 1 },
  }[name] || {};
  try {
    return new Intl.NumberFormat(locale, options).format(value);
  } catch {
    return String(value);
  }
}

function useWords() {
  const host = useHost();
  return { words: { ...ENGLISH, ...(host.strings || {}) }, locale: host.locale || "en" };
}

const columnsOf = (columns, rows) =>
  (columns || Object.keys(rows[0] || {})).map((c) => (typeof c === "string" ? { key: c, label: c } : { label: c.key, ...c }));

const isNumber = (rows, key) => rows.some((r) => typeof r?.[key] === "number");

function order(rows, key, dir) {
  if (!key) return rows;
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a?.[key];
    const y = b?.[key];
    if (typeof x === "number" && typeof y === "number") return (x - y) * sign;
    return String(x ?? "").localeCompare(String(y ?? "")) * sign;
  });
}

function ShowAll({ total, open, onToggle }) {
  const { words } = useWords();
  if (total <= OPEN_ROWS) return null;
  return (
    <Button variant="outline" className="mt-3 min-h-11" onClick={onToggle} aria-expanded={open}>
      {open ? words.showFewer : words.showAll.replace("{n}", String(total))}
    </Button>
  );
}

/**
 * A table of the run's rows: sorted, filtered, 10 at first with "Show all",
 * a total row when asked, and compact cards on a phone (the first column as
 * the line, the sorted value large on the right, two more on one line).
 */
export function DataTable({ rows, columns, sort, dir = "desc", filter, limit = OPEN_ROWS, sum, label, className }) {
  const data = useRun();
  const { words, locale } = useWords();
  const id = useId();
  const all = listOf(rows, data);
  const cols = columnsOf(columns, all);
  const [by, setBy] = useState({ key: sort, dir });
  const [open, setOpen] = useState(false);
  const kept = typeof filter === "function" ? all.filter(filter) : all;
  const sorted = order(kept, by.key, by.dir);
  const shown = open ? sorted : sorted.slice(0, Math.min(limit, OPEN_ROWS));
  const sums = Array.isArray(sum) ? sum : sum ? [sum] : [];
  const totals = Object.fromEntries(sums.map((k) => [k, kept.reduce((n, r) => n + (typeof r?.[k] === "number" ? r[k] : 0), 0)]));
  const cell = (c, r) => format(r?.[c.key], c.format || (isNumber(all, c.key) ? "number" : "text"), locale);
  const numeric = (c) => c.align === "right" || (c.align !== "left" && isNumber(all, c.key));
  const lead = cols[0];
  const big = cols.find((c) => c.key === by.key && c !== lead) || cols.find((c) => c !== lead && isNumber(all, c.key));
  const rest = cols.filter((c) => c !== lead && c !== big).slice(0, 2);
  const flip = (key) => setBy((b) => ({ key, dir: b.key === key && b.dir === "desc" ? "asc" : "desc" }));
  const sortable = cols.filter((c) => c.sort !== false);

  return (
    <div className={cn("@container", className)}>
      <div className="hidden @min-[30rem]:block">
        <table className="w-full border-collapse text-sm">
          {label ? <caption className="mb-2 text-left font-medium">{label}</caption> : null}
          <thead>
            <tr className="border-b border-border">
              {cols.map((c) => (
                <th key={c.key} scope="col" aria-sort={by.key === c.key ? (by.dir === "asc" ? "ascending" : "descending") : undefined} className={cn("py-1 font-medium text-muted-foreground", numeric(c) ? "text-right" : "text-left")}>
                  {c.sort === false ? (
                    c.label
                  ) : (
                    <button type="button" onClick={() => flip(c.key)} className={cn("inline-flex min-h-11 min-w-11 items-center gap-1 rounded-md px-1 hover:text-foreground", numeric(c) && "flex-row-reverse")}>
                      {c.label}
                      <span aria-hidden="true">{by.key === c.key ? (by.dir === "asc" ? "↑" : "↓") : ""}</span>
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} className="border-b border-border/60">
                {cols.map((c, j) =>
                  j === 0 ? (
                    <th key={c.key} scope="row" className="py-2 pr-3 text-left font-normal">{cell(c, r)}</th>
                  ) : (
                    <td key={c.key} className={cn("py-2 pl-3 tabular-nums", numeric(c) ? "text-right" : "text-left")}>{cell(c, r)}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
          {sums.length ? (
            <tfoot>
              <tr className="font-medium">
                {cols.map((c, j) => (
                  <td key={c.key} className={cn("py-2 tabular-nums", j ? "pl-3" : "", numeric(c) ? "text-right" : "text-left")}>
                    {j === 0 ? words.total : c.key in totals ? format(totals[c.key], c.format || "number", locale) : ""}
                  </td>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>

      <div className="@min-[30rem]:hidden">
        {label ? <p className="mb-2 font-medium">{label}</p> : null}
        {sortable.length > 1 ? (
          <div className="mb-3 flex flex-col gap-1">
            <label htmlFor={`${id}-sort`} className="text-sm text-muted-foreground">{words.sortBy}</label>
            <select id={`${id}-sort`} value={by.key || ""} onChange={(e) => setBy({ key: e.target.value, dir: "desc" })} className="min-h-11 rounded-md border border-control bg-background px-3">
              {sortable.map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
          </div>
        ) : null}
        <Card size="sm" className="gap-0 p-0">
        <ul className="divide-y divide-border">
          {shown.map((r, i) => (
            <li key={i} className="px-3 py-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 font-medium break-words">{lead ? cell(lead, r) : null}</span>
                {big ? <span className="shrink-0 text-lg font-semibold tabular-nums"><span className="sr-only">{big.label} </span>{cell(big, r)}</span> : null}
              </div>
              {rest.length ? <p className="text-sm text-muted-foreground">{rest.map((c) => `${c.label} ${cell(c, r)}`).join(" · ")}</p> : null}
            </li>
          ))}
        </ul>
        </Card>
        {sums.length ? <p className="mt-2 text-sm font-medium">{words.total}: {sums.map((k) => `${cols.find((c) => c.key === k)?.label || k} ${format(totals[k], cols.find((c) => c.key === k)?.format || "number", locale)}`).join(" · ")}</p> : null}
      </div>
      <ShowAll total={sorted.length} open={open} onToggle={() => setOpen((o) => !o)} />
    </div>
  );
}
DataTable.doc = {
  summary: "The run's rows as a table; cards on a phone; 10 rows and Show all.",
  props: {
    rows: "path in the run (\"pages\") or an array you filtered",
    columns: "[{ key, label, format, align, sort: false }] or keys; default every key",
    sort: "key to sort by first; dir \"desc\" | \"asc\"",
    filter: "(row) => boolean, from your app's own state",
    limit: "rows at first, at most 10",
    sum: "key or keys to total in a last row",
    label: "what the table is, said above it",
  },
};

/** One number from the run, large, with how it compares, by sign and arrow as well as colour. */
export function KpiTile({ label, value, compare, compareLabel, format: kind = "number", better = "up", className }) {
  const data = useRun();
  const { locale } = useWords();
  const now = pick(data, value);
  const then = pick(data, compare);
  const change = typeof now === "number" && typeof then === "number" && then !== 0 ? (now - then) / Math.abs(then) : null;
  const good = change == null ? null : better === "down" ? change < 0 : change > 0;
  return (
    <Card size="sm" className={cn("gap-1", className)}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-3xl font-semibold tabular-nums">{format(now, kind, locale)}</p>
      {change != null ? (
        <p className={cn("text-sm tabular-nums", good ? "text-success" : "text-destructive")}>
          <span aria-hidden="true">{change > 0 ? "▲ " : change < 0 ? "▼ " : ""}</span>
          {format(change, "percent", locale).replace(/^(?=\d)/, change > 0 ? "+" : "")} {compareLabel || ""} {format(then, kind, locale)}
        </p>
      ) : null}
    </Card>
  );
}
KpiTile.doc = {
  summary: "One headline number, with its comparison.",
  props: {
    label: "what the number is",
    value: "path in the run (\"goal.value\") or a number",
    compare: "an earlier value or a target, drawn as a change (▲ +12% vs target 1,000); never a total the value is a share of, which goes in the label (\"5 of 26 terms\")",
    compareLabel: "words before the compared number (\"vs target\", \"vs last month\")",
    format: "\"number\" | \"compact\" | \"percent\" | \"currency:EUR\" | \"delta\"",
    better: "\"up\" or \"down\": which way is good",
  },
};

/** Ranked bars: a label, a bar and its value; the label above the bar on a phone. */
export function BarList({ rows, label: labelKey, value: valueKey, format: kind = "number", limit = OPEN_ROWS, title, className }) {
  const data = useRun();
  const { locale } = useWords();
  const [open, setOpen] = useState(false);
  const all = order(listOf(rows, data), valueKey, "desc");
  const shown = open ? all : all.slice(0, Math.min(limit, OPEN_ROWS));
  const max = Math.max(...all.map((r) => (typeof r?.[valueKey] === "number" ? r[valueKey] : 0)), 0) || 1;
  return (
    <div className={cn("@container", className)}>
      {title ? <p className="mb-2 font-medium">{title}</p> : null}
      <ul className="flex flex-col gap-2">
        {shown.map((r, i) => (
          <li key={i} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-sm @min-[30rem]:grid-cols-[minmax(0,14rem)_1fr_auto]">
            <span className="min-w-0 break-words">{r?.[labelKey]}</span>
            <span className="col-span-2 row-start-2 h-2 rounded-full bg-muted @min-[30rem]:col-span-1 @min-[30rem]:row-start-auto" aria-hidden="true">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (100 * (r?.[valueKey] || 0)) / max)}%` }} />
            </span>
            <span className="row-start-1 text-right tabular-nums col-start-2 @min-[30rem]:col-start-3">{format(r?.[valueKey], kind, locale)}</span>
          </li>
        ))}
      </ul>
      <ShowAll total={all.length} open={open} onToggle={() => setOpen((o) => !o)} />
    </div>
  );
}
BarList.doc = {
  summary: "Ranked horizontal bars, largest first; 10 and Show all.",
  props: {
    rows: "path in the run or an array",
    label: "key of each row's name",
    value: "key of each row's number",
    format: "as KpiTile",
    title: "what the bars rank",
  },
};

/** What the numbers cannot tell, closed until asked. */
export function Caveats({ items, title, className }) {
  const data = useRun();
  const { words } = useWords();
  const list = listOf(items, data);
  if (!list.length) return null;
  return (
    <details className={cn("rounded-lg border border-border px-3", className)}>
      <summary className="flex min-h-11 cursor-pointer items-center font-medium">{title || words.caveats}</summary>
      <ul className="list-disc pb-3 pl-5 text-sm text-muted-foreground">
        {list.map((c, i) => (
          <li key={i}>{typeof c === "string" ? c : c?.text || c?.line || ""}</li>
        ))}
      </ul>
    </details>
  );
}
Caveats.doc = {
  summary: "The limits of the data, in a closed disclosure.",
  props: { items: "path in the run or an array of lines", title: "default: What this can't tell you" },
};

const CHART_PALETTE = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];

/** Parts of a whole as one segmented horizontal bar with an inline legend. */
export function CategoryBar({ rows, label: labelKey = "label", value: valueKey = "value", format: kind = "number", title, className }) {
  const data = useRun();
  const { locale } = useWords();
  const items = listOf(rows, data).filter((r) => typeof r?.[valueKey] === "number" && Number.isFinite(r[valueKey]) && r[valueKey] >= 0);
  const total = items.reduce((sum, r) => sum + r[valueKey], 0);
  if (!items.length || total <= 0) return null;
  return (
    <div className={cn("flex flex-col gap-2.5", className)}>
      {title ? <p className="font-medium">{title}</p> : null}
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={title || undefined}>
        {items.map((r, i) => (
          <div
            key={i}
            title={`${r?.[labelKey]}: ${format(r?.[valueKey], kind, locale)}`}
            style={{ width: `${((r[valueKey] / total) * 100).toFixed(2)}%`, backgroundColor: CHART_PALETTE[i % CHART_PALETTE.length] }}
            className="h-full border-r border-card last:border-r-0"
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
        {items.map((r, i) => (
          <li key={i} className="inline-flex items-center gap-1.5">
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: CHART_PALETTE[i % CHART_PALETTE.length] }} aria-hidden="true" />
            <span className="font-medium">{r?.[labelKey]}</span>
            <span className="text-muted-foreground tabular-nums">
              {format(r?.[valueKey], kind, locale)} ({format(r[valueKey] / total, "percent", locale)})
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
CategoryBar.doc = {
  summary: "Parts of a whole as a segmented bar with percentages.",
  props: {
    rows: "path in the run or an array",
    label: "key of each segment's name (default \"label\")",
    value: "key of each segment's number (default \"value\")",
    format: "as KpiTile",
    title: "what the bar splits",
  },
};

const TRACKER_BAR = { ok: "bg-success", warn: "bg-warning", fail: "bg-destructive", off: "bg-muted-foreground/30" };

/** Sequential status ticks over days, checks, or slots. */
export function Tracker({ rows, label: labelKey = "label", status: statusKey = "status", detail: detailKey = "detail", title, className }) {
  const data = useRun();
  const items = listOf(rows, data);
  if (!items.length) return null;
  const dense = items.length > 24;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {title ? <p className="font-medium">{title}</p> : null}
      <div className={cn("flex h-7 w-full items-stretch", dense ? "gap-0.5" : "gap-1")} role="list" aria-label={title || undefined}>
        {items.map((r, i) => {
          const st = String(r?.[statusKey] || "off");
          const tip = [r?.[labelKey], st, r?.[detailKey]].filter(Boolean).join(" · ");
          return (
            <div
              key={i}
              role="listitem"
              title={tip}
              aria-label={tip}
              className={cn(dense ? "min-w-0.5 flex-1 rounded-xs transition-opacity hover:opacity-80" : "min-w-1 flex-1 rounded-xs transition-opacity hover:opacity-80", TRACKER_BAR[st] || TRACKER_BAR.off)}
            />
          );
        })}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{items[0]?.[labelKey] || ""}</span>
        <span>{items.length > 1 ? items[items.length - 1]?.[labelKey] || "" : ""}</span>
      </div>
    </div>
  );
}
Tracker.doc = {
  summary: "Sequential status strip (ok, warn, fail, off) across days or checks.",
  props: {
    rows: "path in the run or an array",
    label: "key of each tick's label (default \"label\")",
    status: "key holding \"ok\" | \"warn\" | \"fail\" | \"off\" (default \"status\")",
    detail: "optional detail shown on hover",
    title: "what the strip tracks",
  },
};

/** Mermaid diagram rendered safely via the host without adding bundle bloat. */
export function Diagram({ chart, title, note, className }) {
  const data = useRun();
  const { words } = useWords();
  const source = typeof chart === "string" ? (pick(data, chart) ?? chart) : "";
  const text = typeof source === "string" ? source.trim() : "";
  const container = useRef(null);
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!text) return undefined;
    let alive = true;
    setError("");
    renderDiagram(text).then(
      (clean) => { if (alive) setSvg(clean); },
      (err) => { if (alive) setError(err?.message || "Diagram failed"); },
    );
    return () => { alive = false; };
  }, [text]);

  useEffect(() => {
    const host = container.current;
    if (!host || !svg || typeof DOMParser === "undefined") return;
    const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    if (parsed?.documentElement?.localName === "svg") {
      host.replaceChildren(document.importNode(parsed.documentElement, true));
    }
  }, [svg]);

  if (!text) return null;
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {title ? <p className="font-medium">{title}</p> : null}
      {error ? (
        <pre className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">{text}</pre>
      ) : (
        <div ref={container} className="overflow-x-auto rounded-lg border border-border bg-background p-3">
          {!svg ? <span className="text-xs text-muted-foreground">{words.renderingDiagram}</span> : null}
        </div>
      )}
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}
Diagram.doc = {
  summary: "Flowchart, sequence, or architecture diagram (Mermaid source, host-rendered SVG).",
  props: {
    chart: "path in the run or raw Mermaid definition string",
    title: "what the diagram shows",
    note: "optional takeaway under the diagram",
  },
};
