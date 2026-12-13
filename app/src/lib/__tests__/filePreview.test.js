import { describe, expect, it } from "vitest";
import {
  Preview,
  cellNumber,
  columnKinds,
  guessDelimiter,
  parseDelimited,
  previewKind,
  readJson,
  sortRows,
} from "../filePreview";

describe("parseDelimited", () => {
  it("reads quoted fields with commas, quotes and line breaks inside", () => {
    const text = 'name,note,spend\n"Acme, Inc.","said ""hi""\nthen left",1200\nBeta,,30\n';
    const { header, rows, total } = parseDelimited(text);
    expect(header).toEqual(["name", "note", "spend"]);
    expect(rows).toEqual([["Acme, Inc.", 'said "hi"\nthen left', "1200"], ["Beta", "", "30"]]);
    expect(total).toBe(2);
  });

  it("drops a byte-order mark and reads CRLF", () => {
    const { header, rows } = parseDelimited("﻿a,b\r\n1,2\r\n");
    expect(header).toEqual(["a", "b"]);
    expect(rows).toEqual([["1", "2"]]);
  });

  it("finds a semicolon delimiter, as a European export writes it", () => {
    const text = "Kampagne;Kosten;Klicks\nSommer;1.234,56;812\n";
    expect(guessDelimiter(text)).toBe(";");
    const { rows, delimiter } = parseDelimited(text);
    expect(delimiter).toBe(";");
    expect(rows[0]).toEqual(["Sommer", "1.234,56", "812"]);
  });

  it("takes a delimiter it is given, skips blank lines and fits rows to the header", () => {
    const { rows } = parseDelimited("a\tb\n\n1\n2\t3\t4\n", { delimiter: "\t" });
    expect(rows).toEqual([["1", ""], ["2", "3"]]);
  });

  it("keeps the first rows and counts the rest", () => {
    const text = ["n", ...Array.from({ length: 2500 }, (_, i) => String(i))].join("\n");
    const { rows, total } = parseDelimited(text, { maxRows: 1000 });
    expect(rows).toHaveLength(1000);
    expect(total).toBe(2500);
  });

  it("leaves a formula as the text it is", () => {
    expect(parseDelimited('a\n"=HYPERLINK(""x"")"\n').rows[0][0]).toBe('=HYPERLINK("x")');
  });
});

describe("numbers in cells", () => {
  it("reads what exports write", () => {
    expect(cellNumber("1,234.5")).toBe(1234.5);
    expect(cellNumber("1.234,5")).toBe(1234.5);
    expect(cellNumber("€ 30")).toBe(30);
    expect(cellNumber("4.2%")).toBe(4.2);
    expect(cellNumber("(12)")).toBe(-12);
    expect(cellNumber("2026-11-03")).toBeNull();
    expect(cellNumber("")).toBeNull();
  });

  it("calls a column numbers when nine in ten filled cells are", () => {
    const rows = [["North", "12"], ["South", ""], ["East", "n/a"], ...Array.from({ length: 9 }, () => ["x", "3"])];
    expect(columnKinds(["region", "signups"], rows)).toEqual(["text", "number"]);
    expect(columnKinds(["a"], [["1"], ["two"]])).toEqual(["text"]);
  });

  it("sorts by value, blanks last either way", () => {
    const rows = [["a", "10"], ["b", ""], ["c", "9"], ["d", "1,000"]];
    expect(sortRows(rows, 1, { kind: "number" }).map((r) => r[0])).toEqual(["c", "a", "d", "b"]);
    expect(sortRows(rows, 1, { kind: "number", descending: true }).map((r) => r[0])).toEqual(["d", "a", "c", "b"]);
    expect(sortRows([["item 10"], ["item 9"]], 0).map((r) => r[0])).toEqual(["item 9", "item 10"]);
  });
});

describe("previewKind", () => {
  it.each([
    ["text/csv", "a.csv", Preview.TABLE],
    ["", "export.tsv", Preview.TABLE],
    ["application/pdf", "deck.pdf", Preview.PDF],
    ["image/png", "shot.png", Preview.IMAGE],
    ["image/svg+xml", "chart.svg", Preview.IMAGE],
    ["image/heic", "photo.heic", Preview.CARD],
    ["video/mp4", "clip.mp4", Preview.VIDEO],
    ["audio/mpeg", "memo.mp3", Preview.AUDIO],
    ["application/json", "data.json", Preview.JSON],
    ["application/vnd.duct.table+json", "", Preview.JSON],
    ["text/markdown", "notes.md", Preview.MARKDOWN],
    ["text/html", "page.html", Preview.HTML],
    ["text/plain", "log.txt", Preview.TEXT],
    ["", "script.py", Preview.TEXT],
    ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "q3.xlsx", Preview.CARD],
    ["application/octet-stream", "blob", Preview.CARD],
  ])("%s %s is a %s", (type, name, kind) => {
    expect(previewKind(type, name)).toBe(kind);
  });
});

describe("readJson", () => {
  it("parses, or says why not", () => {
    expect(readJson('{"a":[1,2]}').value).toEqual({ a: [1, 2] });
    expect(readJson("{nope").error).toBeTruthy();
  });
});
