import { describe, expect, it } from "vitest";

import { ariaSort, filterByValues, filterOptions, filterRows, nextSort, orderRows } from "../tableView.js";

describe("a table on the board", () => {
  it("sorts up, then down, then back to the order it came in", () => {
    const up = nextSort(null, "Clicks");
    expect(up).toEqual({ key: "Clicks", descending: false });
    const down = nextSort(up, "Clicks");
    expect(ariaSort(down, "Clicks")).toBe("descending");
    expect(nextSort(down, "Clicks")).toBeNull();
    expect(nextSort(down, "Position")).toEqual({ key: "Position", descending: false });
  });

  it("orders numbers as numbers and words as words, blanks last either way", () => {
    const rows = [{ v: 9 }, { v: null }, { v: 120 }, { v: 15 }];
    expect(orderRows(rows, (r) => r.v).map((r) => r.v)).toEqual([9, 15, 120, null]);
    expect(orderRows(rows, (r) => r.v, { descending: true }).map((r) => r.v)).toEqual([120, 15, 9, null]);
    expect(orderRows([{ v: "page 10" }, { v: "page 9" }], (r) => r.v).map((r) => r.v)).toEqual(["page 9", "page 10"]);
  });

  it("keeps the rows holding every word, whatever the case or the accents", () => {
    const rows = ["Break even ROAS calculator", "Google Ads cost calculator", "Crème brûlée ads"];
    expect(filterRows(rows, "roas calc", (r) => r)).toEqual(["Break even ROAS calculator"]);
    expect(filterRows(rows, "creme", (r) => r)).toEqual(["Crème brûlée ads"]);
    expect(filterRows(rows, "  ", (r) => r)).toBe(rows);
  });

  it("builds pill filter options only for filter columns with 2 to 8 distinct values", () => {
    const rows = [
      { page: "/a", channel: "Organic", status: "Active" },
      { page: "/b", channel: "Paid", status: "Active" },
      { page: "/c", channel: "Organic", status: "Active" },
    ];
    const cols = [
      { field: "page", title: "Page" },
      { field: "channel", title: "Channel", filter: true },
      { field: "status", title: "Status", filter: true },
    ];
    expect(filterOptions(rows, cols)).toEqual([{ field: "channel", title: "Channel", values: ["Organic", "Paid"] }]);
    expect(filterByValues(rows, { channel: "Paid" })).toEqual([rows[1]]);
    expect(filterByValues(rows, { channel: "" })).toEqual(rows);
  });
});
