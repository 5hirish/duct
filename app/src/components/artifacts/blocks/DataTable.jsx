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
 *   number   1,240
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
  return formatNumber(value, { locale });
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
 * On a narrow screen the table scrolls inside its card and the page does not.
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
      <div className="overflow-x-auto">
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
                  return (
                    <TableCell
                      key={c.title}
                      title={!c.format && typeof cellValue === "string" && cellValue.length > 18 ? cellValue : undefined}
                      className={cn(
                        "first:pl-6 last:pr-6",
                        // Narrow, the name gives way so the first two numbers stay on screen.
                        numeric(c) ? "text-right tabular-nums" : c.format === "text" ? "min-w-[8rem] text-muted-foreground" : "max-w-[9rem] truncate font-medium @md:max-w-[18rem]",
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
