// What a person does to a table on the board: sort it by a column and filter
// it by words. Shared by a report's table (components/artifacts/blocks/
// DataTable.jsx) and a .csv frame (components/canvas/FilePreview.jsx), so the
// two read the same way: the board is where Duct's figures are read, and a
// table you cannot sort or search is a picture of a table.

/** From this many rows a table offers a filter; fewer are read at a glance. */
export const FILTER_FROM = 8;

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
