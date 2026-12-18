"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatNumber, formatPercent } from "@/lib/format";
import { FILTER_FROM, ariaSort, filterByValues, filterOptions, filterRows, nextSort, orderRows } from "@/lib/tableView";
import { cn } from "@/lib/utils";

/**
 * How a column's numbers are written. The run holds numbers, never text, so
 * two runs can be compared; the layout says how each column reads.
 *
 *   number   1,240: whole, because a count of people or visits has no
 *            tenth (an attributed conversion of 56.3 reads as 56)
 *   change   +412, −38: signed, and coloured by direction. The column
 *            names two fields (`field` and `against`) and the app subtracts,
 *            because a run quotes what a source returned and never a figure
 *            the model worked out
 *   percent  4.2%, from a fraction between 0 and 1
 *   decimal  7.4: one place, for a position or a rate
 *   text     words the run wrote for that cell (an experiment's status),
 *            drawn as they are, in the body's weight and not truncated
 */
function cell(value, format, locale) {
  if (value === null || value === undefined || value === "") return "–";
  if (format === "text" || typeof value !== "number") return String(value);
  if (format === "percent") return formatPercent(value, { locale });
  if (format === "decimal") return formatNumber(Math.round(value * 10) / 10, { locale });
  if (format === "change") {
    const sign = value > 0 ? "+" : value < 0 ? "−" : "±";
    return `${sign}${formatNumber(Math.abs(value), { locale })}`;
  }
  return formatNumber(Math.round(value), { locale });
}

/** One number less another, or nothing when either is missing. */
/** Whether a column holds numbers, which right-align and read down. */
const numeric = (c) => Boolean(c.format) && c.format !== "text";

const difference = (now, before) => (typeof now === "number" && typeof before === "number" ? now - before : null);

/**
 * Rows the report found, under columns the layout fixed.
 *
 * The first column is the thing each row is about (a query, a page) and may
 * be long, so it truncates and carries its whole text as a title; the rest
 * are numbers, right-aligned in tabular figures so a column can be read down.
 * On a phone each row stacks as a card of its own, the name over its figures,
 * so no column the point rests on is off the side of the screen.
 */
export default function DataTable({ block, ctx }) {
  const { t, i18n } = useLingui();
  const all = block.rows;
  const columns = block.columns || [];
  // Sorted by a press on a column's name, and filtered by words once there
  // are enough rows to look for one (lib/tableView.js): the board is where
  // these are read, so they are worked with there.
  const [sort, setSort] = useState(null);
  const [query, setQuery] = useState("");
  const [activeFilters, setActiveFilters] = useState({});
  const facets = useMemo(() => filterOptions(all, columns), [all, columns]);
  const rows = useMemo(() => {
    const list = all || [];
    const valueOf = (row, c) => (c.against ? difference(row[c.field], row[c.against]) : row[c.field]);
    const faceted = filterByValues(list, activeFilters);
    const found = filterRows(faceted, query, (row) => columns.map((c) => row[c.field]).join(" "));
    const by = columns.find((c) => c.title === sort?.key);
    return by ? orderRows(found, (row) => valueOf(row, by), { descending: sort.descending }) : found;
  }, [all, columns, activeFilters, query, sort]);
  if (!all?.length || columns.length === 0) return null;
  // A column no row has a value for is left out, as an empty block is: a
  // report stored before a column existed (an older growth report has no
  // earlier period, so no Change) would otherwise show a column of dashes.
  const value = (row, c) => (c.against ? difference(row[c.field], row[c.against]) : row[c.field]);
  const shownColumns = columns.filter((c, i) => i === 0 || all.some((row) => { const v = value(row, c); return v !== null && v !== undefined && v !== ""; }));
  const [first] = columns;
  const showSearch = Boolean(block.searchable) || all.length >= FILTER_FROM;
  return (
    <Card className="gap-0 p-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-6 pb-2 pt-5">
        <h2 className="text-sm font-semibold">{block.title}</h2>
        {block.source && <p className="text-xs text-muted-foreground">{block.source}</p>}
      </div>
      {facets.length > 0 && (
        <div className="flex flex-col gap-2 px-6 pb-3">
          {facets.map((facet) => {
            const current = activeFilters[facet.field] || "";
            return (
              <div key={facet.field} className="flex flex-wrap items-center gap-1.5" role="group" aria-label={ctx.text ? ctx.text(facet.title) : facet.title}>
                <button
                  type="button"
                  aria-pressed={!current}
                  onClick={() => setActiveFilters((prev) => ({ ...prev, [facet.field]: "" }))}
                  className={cn(
                    "min-h-7 rounded-full border px-2.5 text-xs font-medium transition-colors",
                    !current ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Trans>All</Trans>
                </button>
                {facet.values.map((val) => {
                  const on = current === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setActiveFilters((prev) => ({ ...prev, [facet.field]: on ? "" : val }))}
                      className={cn(
                        "min-h-7 rounded-full border px-2.5 text-xs font-medium transition-colors",
                        on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {val}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
      {showSearch && (
        <div className="relative px-6 pb-3">
          <Search className="pointer-events-none absolute left-8 top-1/2 size-3.5 -translate-y-[calc(50%+0.375rem)] text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t`Filter rows`}
            aria-label={t`Filter the rows of ${block.title}`}
            className="h-8 pl-7 text-xs"
          />
        </div>
      )}
      {rows.length === 0 && <p className="border-t border-border/60 px-6 py-4 text-xs text-muted-foreground">{t`No row matches that.`}</p>}
      <ul className="flex flex-col divide-y divide-border/60 border-t border-border/60 @md:hidden">
        {rows.map((row, i) => (
          <li key={`${row[first.field]}-${i}`} className="flex flex-col gap-1.5 px-6 py-3">
            <p className="text-sm font-medium">{cell(value(row, first), first.format === "text" ? "text" : undefined, i18n.locale)}</p>
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(5rem,1fr))] gap-x-3 gap-y-1">
              {shownColumns.slice(1).map((c) => {
                const cellValue = value(row, c);
                const moved = c.format === "change" && typeof cellValue === "number";
                return (
                  <div key={c.title} className="flex flex-col">
                    <dt className="text-2xs text-muted-foreground">{ctx.text(c.title)}</dt>
                    <dd className={cn("text-sm tabular-nums", moved && cellValue > 0 && "text-success", moved && cellValue < 0 && "text-destructive")}>
                      {cell(cellValue, c.format, i18n.locale)}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto @md:block">
        <Table>
          <TableHeader>
            <TableRow>
              {shownColumns.map((c) => {
                const on = sort?.key === c.title;
                const Icon = on ? (sort.descending ? ArrowDown : ArrowUp) : ArrowUpDown;
                const name = ctx.text(c.title);
                return (
                  <TableHead key={c.title} aria-sort={ariaSort(sort, c.title)} className={cn("p-0 first:pl-4 last:pr-4", numeric(c) && "text-right")}>
                    <button
                      type="button"
                      onClick={() => setSort((was) => nextSort(was, c.title))}
                      title={t`Sort by ${name}`}
                      className={cn(
                        "inline-flex h-full w-full items-center gap-1 rounded-sm px-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                        numeric(c) && "flex-row-reverse",
                      )}
                    >
                      <span className="truncate">{name}</span>
                      <Icon className={cn("size-3 shrink-0", on ? "text-foreground" : "opacity-40")} aria-hidden="true" />
                    </button>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, i) => (
              <TableRow key={`${row[first.field]}-${i}`}>
                {shownColumns.map((c) => {
                  const cellValue = value(row, c);
                  const moved = c.format === "change" && typeof cellValue === "number";
                  // The first column names the row whatever its format: a
                  // page name in grey read as less than the numbers beside it.
                  const label = c === first;
                  return (
                    <TableCell
                      key={c.title}
                      title={(label || !c.format) && typeof cellValue === "string" && cellValue.length > 18 ? cellValue : undefined}
                      className={cn(
                        "first:pl-6 last:pr-6",
                        // Narrow, the name gives way so the first two numbers stay on screen.
                        label ? "max-w-[18rem] truncate font-medium" : numeric(c) ? "text-right tabular-nums text-foreground/85" : c.format === "text" ? "min-w-[8rem] text-muted-foreground" : "max-w-[18rem] truncate font-medium",
                        moved && cellValue > 0 && "text-success",
                        moved && cellValue < 0 && "text-destructive",
                      )}
                    >
                      {cell(cellValue, c.format, i18n.locale)}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {block.note && <p className="px-6 pb-5 pt-3 text-xs text-muted-foreground">{block.note}</p>}
    </Card>
  );
}
