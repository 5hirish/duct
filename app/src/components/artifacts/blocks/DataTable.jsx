"use client";

import { useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatNumber, formatPercent } from "@/lib/format";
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
  const { i18n } = useLingui();
  const rows = block.rows || [];
  const columns = block.columns || [];
  if (rows.length === 0 || columns.length === 0) return null;
  // A column no row has a value for is left out, as an empty block is: a
  // report stored before a column existed (an older growth report has no
  // earlier period, so no Change) would otherwise show a column of dashes.
  const value = (row, c) => (c.against ? difference(row[c.field], row[c.against]) : row[c.field]);
  const shownColumns = columns.filter((c, i) => i === 0 || rows.some((row) => { const v = value(row, c); return v !== null && v !== undefined && v !== ""; }));
  const [first] = columns;
  return (
    <Card className="gap-0 p-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-6 pb-2 pt-5">
        <h2 className="text-sm font-semibold">{block.title}</h2>
        {block.source && <p className="text-xs text-muted-foreground">{block.source}</p>}
      </div>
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
              {shownColumns.map((c) => (
                <TableHead key={c.title} className={cn("first:pl-6 last:pr-6", numeric(c) && "text-right")}>{ctx.text(c.title)}</TableHead>
              ))}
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
                        label ? "max-w-[18rem] truncate font-medium" : numeric(c) ? "text-right tabular-nums" : c.format === "text" ? "min-w-[8rem] text-muted-foreground" : "max-w-[18rem] truncate font-medium",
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
