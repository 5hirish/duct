// What a person does to a table on the board: sort it by a column and filter
// it by words. Shared by a report's table (components/artifacts/blocks/
// DataTable.jsx) and a .csv frame (components/canvas/FilePreview.jsx), so the
// two read the same way: the board is where Duct's figures are read, and a
// table you cannot sort or search is a picture of a table.

/** From this many rows a table offers a filter; fewer are read at a glance. */
export const FILTER_FROM = 8;
/** Minimum and maximum distinct values for a column pill filter. */
export const MIN_FILTER_OPTIONS = 2;
export const MAX_FILTER_OPTIONS = 8;

/**
 * Distinct values for each column marked `filter: true`, when there are
 * between 2 and 8 unique non-empty values (a pill bar worth showing).
 */
export function filterOptions(rows, columns) {
  const list = Array.isArray(rows) ? rows : [];
  const cols = Array.isArray(columns) ? columns : [];
  const out = [];
  for (const col of cols) {
    if (!col?.filter || !col.field) continue;
    const seen = [];
    for (const row of list) {
      const raw = row?.[col.field];
      if (raw === null || raw === undefined) continue;
      const val = String(raw).trim();
      if (val && !seen.includes(val)) seen.push(val);
    }
    if (seen.length >= MIN_FILTER_OPTIONS && seen.length <= MAX_FILTER_OPTIONS) {
      out.push({ field: col.field, title: col.title || col.field, values: seen });
    }
  }
  return out;
}

/** Rows matching every active `{ [field]: value }` column filter. */
export function filterByValues(rows, active) {
  const list = Array.isArray(rows) ? rows : [];
  const entries = Object.entries(active || {}).filter(([, v]) => typeof v === "string" && v !== "");
  if (entries.length === 0) return list;
  return list.filter((row) => entries.every(([field, want]) => String(row?.[field] ?? "").trim() === want));
}

/** The sort after a press on column `key`: ascending, then descending, then
 *  back to the order the table came in. */
export function nextSort(sort, key) {
  if (sort?.key !== key) return { key, descending: false };
  return sort.descending ? null : { key, descending: true };
}

/** What `aria-sort` says for column `key`. */
export function ariaSort(sort, key) {
  if (sort?.key !== key) return "none";
  return sort.descending ? "descending" : "ascending";
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const blank = (v) => v === null || v === undefined || String(v).trim() === "";

/** `rows` ordered by `valueOf(row)`: numbers as numbers, words as words, and a
 *  blank always last whichever way it runs. Stable. */
export function orderRows(rows, valueOf, { descending = false } = {}) {
  const sign = descending ? -1 : 1;
  return rows
    .map((row, i) => [row, valueOf(row), i])
    .sort(([, x, i], [, y, j]) => {
      if (blank(x) || blank(y)) return blank(x) === blank(y) ? i - j : blank(x) ? 1 : -1;
      const n = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
      return n === 0 ? i - j : sign * n;
    })
    .map(([row]) => row);
}

/** The rows whose text holds every word of `query`, case and accents aside. */
export function filterRows(rows, query, textOf) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((row) => {
    const text = fold(textOf(row));
    return words.every((word) => text.includes(word));
  });
}

function fold(text) {
  return String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
